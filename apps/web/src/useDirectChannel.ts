import { useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import {
  envelopeSchema,
  type Envelope,
} from "../../../packages/contracts/src/messages";
import { api } from "./api";

type Options = {
  enabled: boolean;
  connected: boolean;
  socket: React.RefObject<Socket | null>;
  conversationId?: string;
  ownId: string;
  peerId?: string;
  ownKeyId?: string;
  peerKeyId?: string;
  receive: (e: Envelope) => Promise<void>;
};
export function useDirectChannel(options: Options) {
  const [active, setActive] = useState(false);
  const channel = useRef<RTCDataChannel | null>(null);
  const receive = useRef(options.receive);
  receive.current = options.receive;
  useEffect(() => {
    const { conversationId, ownId, peerId, ownKeyId, peerKeyId } = options;
    const socket = options.socket.current;
    if (
      !options.enabled ||
      !options.connected ||
      !socket ||
      !conversationId ||
      !peerId ||
      !ownKeyId ||
      !peerKeyId ||
      !("RTCPeerConnection" in window)
    ) {
      setActive(false);
      return;
    }
    let pc: RTCPeerConnection | undefined;
    let cancelled = false;
    let starting = false;
    let candidates: RTCIceCandidateInit[] = [];
    const close = () => {
      channel.current?.close();
      channel.current = null;
      pc?.close();
      pc = undefined;
      candidates = [];
      setActive(false);
    };
    const signal = (payload: object) =>
      new Promise<void>((resolve, reject) => {
        socket.timeout(5000).emit(
          "signal",
          {
            conversationId,
            senderKeyId: ownKeyId,
            recipientKeyId: peerKeyId,
            ...payload,
          },
          (err: Error | null, result: { ok?: boolean; error?: string }) =>
            err || !result?.ok
              ? reject(new Error("Peer channel unavailable"))
              : resolve(),
        );
      });
    const attach = (data: RTCDataChannel) => {
      channel.current = data;
      data.onopen = () => {
        if (!cancelled) setActive(true);
      };
      data.onclose = () => setActive(false);
      data.onerror = () => setActive(false);
      data.onmessage = async (event) => {
        if (
          cancelled ||
          typeof event.data !== "string" ||
          event.data.length > 24000
        )
          return;
        try {
          const e = envelopeSchema.parse(JSON.parse(event.data));
          if (
            e.conversationId !== conversationId ||
            e.senderId !== peerId ||
            e.recipientId !== ownId ||
            e.senderKeyId !== peerKeyId ||
            e.recipientKeyId !== ownKeyId
          )
            return;
          // Authorization is still enforced by the backend even over an existing peer channel.
          const { message } = await api(
            `/conversations/${conversationId}/messages/${e.id}`,
          );
          if (
            !cancelled &&
            message.ciphertext === e.ciphertext &&
            message.nonce === e.nonce &&
            message.senderKeyId === e.senderKeyId &&
            message.recipientKeyId === e.recipientKeyId
          )
            await receive.current(e);
        } catch {
          /* Invalid, blocked or unavailable envelopes are never rendered. */
        }
      };
    };
    const create = async () => {
      if (pc) return pc;
      const config = await api(`/conversations/${conversationId}/transport`);
      if (cancelled || !config.enabled) {
        close();
        return undefined;
      }
      if (pc) return pc;
      pc = new RTCPeerConnection({ iceServers: config.iceServers });
      pc.onicecandidate = (event) => {
        if (event.candidate)
          void signal({ candidate: event.candidate.toJSON() }).catch(close);
      };
      pc.ondatachannel = (event) => attach(event.channel);
      pc.onconnectionstatechange = () => {
        if (
          pc?.connectionState === "failed" ||
          pc?.connectionState === "closed"
        )
          close();
      };
      return pc;
    };
    const start = async () => {
      if (starting || cancelled) return;
      starting = true;
      try {
        const connection = await create();
        if (
          connection &&
          ownId < peerId &&
          connection.signalingState === "stable" &&
          !channel.current
        ) {
          attach(connection.createDataChannel("haven-v1", { ordered: true }));
          await connection.setLocalDescription(await connection.createOffer());
          await signal({
            description: {
              type: "offer",
              sdp: connection.localDescription!.sdp,
            },
          });
        }
      } catch {
        close();
      } finally {
        starting = false;
      }
    };
    const onSignal = async (data: any) => {
      if (
        cancelled ||
        data.conversationId !== conversationId ||
        data.fromUserId !== peerId ||
        data.senderKeyId !== peerKeyId ||
        data.recipientKeyId !== ownKeyId
      )
        return;
      try {
        const connection = await create();
        if (!connection || cancelled) return;
        if (data.description) {
          if (data.description.type === "offer" && ownId < peerId) return;
          await connection.setRemoteDescription(data.description);
          for (const candidate of candidates)
            await connection.addIceCandidate(candidate);
          candidates = [];
          if (data.description.type === "offer") {
            await connection.setLocalDescription(
              await connection.createAnswer(),
            );
            await signal({
              description: {
                type: "answer",
                sdp: connection.localDescription!.sdp,
              },
            });
          }
        } else if (data.candidate) {
          if (connection.remoteDescription)
            await connection.addIceCandidate(data.candidate);
          else if (candidates.length < 100) candidates.push(data.candidate);
        }
      } catch {
        close();
      }
    };
    const transportChanged = (data: { conversationId: string }) => {
      if (data.conversationId === conversationId)
        void api(`/conversations/${conversationId}/transport`)
          .then((config) => {
            if (config.enabled) void start();
            else close();
          })
          .catch(close);
    };
    socket.on("signal", onSignal);
    socket.on("transport", transportChanged);
    void start();
    const retry = setInterval(() => {
      if (!starting && !cancelled && channel.current?.readyState !== "open") {
        close();
        void start();
      }
    }, 5000);
    return () => {
      cancelled = true;
      clearInterval(retry);
      socket.off("signal", onSignal);
      socket.off("transport", transportChanged);
      close();
    };
  }, [
    options.enabled,
    options.connected,
    options.conversationId,
    options.ownId,
    options.peerId,
    options.ownKeyId,
    options.peerKeyId,
  ]);
  return {
    active,
    send: (envelope: Envelope) => {
      if (
        channel.current?.readyState === "open" &&
        channel.current.bufferedAmount < 64_000
      )
        channel.current.send(JSON.stringify(envelope));
    },
  };
}
