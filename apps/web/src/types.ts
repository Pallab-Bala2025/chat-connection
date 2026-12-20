import type { Profile } from "../../../packages/contracts/src/auth";
export type Conversation = {
  id: string;
  createdAt: string;
  peer: Profile;
  unavailable: boolean;
  online: boolean;
};
export type PublicIdentity = { id: string; userId: string; publicKey: string };
export type Settings = {
  notifications: {
    invitations: boolean;
    messages: boolean;
    browser: boolean;
    sound: boolean;
    notifyUnblock: boolean;
  };
  privacy: {
    discoverable: boolean;
    presence: boolean;
    readReceipts: boolean;
    directConnection: boolean;
  };
};
export const defaults: Settings = {
  notifications: {
    invitations: true,
    messages: true,
    browser: false,
    sound: false,
    notifyUnblock: false,
  },
  privacy: {
    discoverable: false,
    presence: false,
    readReceipts: false,
    directConnection: false,
  },
};
