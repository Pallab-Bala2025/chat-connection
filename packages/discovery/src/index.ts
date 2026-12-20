import type { Profile } from "../../contracts/src/auth";
export type RoomResult = {
  room: { id: string; expiresAt: string; code?: string };
  users: Profile[];
};
export interface DiscoveryProvider {
  readonly capabilities: {
    physicalProximity: boolean;
    requiresDevicePermission: boolean;
  };
  create(): Promise<RoomResult>;
  join(code: string): Promise<RoomResult>;
  list(roomId: string): Promise<RoomResult>;
  leave(roomId: string): Promise<unknown>;
}
// A native provider can implement this interface with native BLE/Wi-Fi APIs.
// Room membership is not physical proximity evidence.
export class RoomCodeDiscovery implements DiscoveryProvider {
  readonly capabilities = {
    physicalProximity: false,
    requiresDevicePermission: false,
  };
  constructor(
    private request: <T>(
      path: string,
      method?: string,
      body?: unknown,
    ) => Promise<T>,
  ) {}
  create() {
    return this.request<RoomResult>("/discovery/rooms", "POST", {});
  }
  join(code: string) {
    return this.request<RoomResult>("/discovery/rooms", "POST", { code });
  }
  list(roomId: string) {
    return this.request<RoomResult>(`/discovery/rooms/${roomId}`);
  }
  leave(roomId: string) {
    return this.request(`/discovery/rooms/${roomId}`, "DELETE");
  }
}
