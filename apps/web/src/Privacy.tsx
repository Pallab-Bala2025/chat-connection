import {
  Leaf,
  ArrowLeft,
  ShieldCheck,
  LockKeyhole,
  EyeOff,
} from "lucide-react";
export function Privacy({ standalone = false }: { standalone?: boolean }) {
  return (
    <article className={`privacy-copy ${standalone ? "standalone" : ""}`}>
      {standalone && (
        <a className="back-link" href="/">
          <ArrowLeft size={16} /> Back to Chat Connection
        </a>
      )}
      <div className="feature-icon">
        <Leaf size={26} />
      </div>
      <span className="eyebrow">YOUR PRIVACY, IN PLAIN LANGUAGE</span>
      <h1>
        A conversation.
        <br />
        Not a data collection.
      </h1>
      <p>
        Chat Connection helps people connect through shared room codes and
        verified, encrypted conversations. A shared room does not prove someone
        is nearby.
      </p>
      <div className="privacy-grid">
        <section>
          <LockKeyhole />
          <h3>What stays with you</h3>
          <p>
            Message text, private encryption keys, and your vault passphrase
            stay in your browser. Local history and private keys are encrypted
            in IndexedDB. Your account password cannot unlock or recover this
            vault.
          </p>
        </section>
        <section>
          <ShieldCheck />
          <h3>What the service stores</h3>
          <p>
            Your username, display name, password hash, sessions, public keys,
            invitations, blocks, preferences, delivery metadata, and encrypted
            message envelopes. Network providers and the service can observe
            connection addresses and timing. Email is not collected for new
            accounts; previously supplied email addresses remain with existing
            accounts until account deletion.
          </p>
        </section>
        <section>
          <EyeOff />
          <h3>Permissions are your choice</h3>
          <p>
            Browser notifications are optional and requested only when you
            enable them. Alerts never include message text. Chat Connection does
            not request camera, microphone, location, contacts, clipboard,
            files, or screen access. There are no attachments, trackers,
            analytics, or ads.
          </p>
        </section>
      </div>
      <h3>Keeping and deleting information</h3>
      <p>
        Server message ciphertext is retained for up to 30 days. Notification
        history is retained for 30 days. Local history lasts until you delete it
        or clear browser storage. Local deletion affects this browser; it does
        not delete a recipient’s copy. Blocks do not expire. Database backups
        follow your deployment provider’s configured retention. You can
        permanently delete your account in Privacy & security. This removes your
        server account and conversations, and clears this browser’s vault.
        Operational security logs contain event types, account IDs and
        timestamps, never message text or encryption secrets. Hosting providers
        may also retain access logs.
      </p>
      <h3>Trust and verification</h3>
      <p>
        Compare the conversation’s safety number in person or through another
        trusted channel before messaging. A changed key requires verification
        again. The initial encryption design does not provide forward secrecy.
        Compromised devices, extensions, or frontend code can expose unlocked
        messages.
      </p>
      <h3>Direct connections</h3>
      <p>
        Optional WebRTC connections may reveal your network address to your
        conversation partner and involve configured TURN infrastructure. They
        are off by default. Normal messaging uses a ciphertext relay and works
        without a direct connection.
      </p>
      <h3>Your device is your responsibility</h3>
      <p>
        There is one active messaging identity per account. Replacing it does
        not transfer old history. Losing this browser’s storage or your vault
        passphrase can permanently lose access. Encrypted backup is planned;
        Chat Connection does not silently upload your vault.
      </p>
    </article>
  );
}
