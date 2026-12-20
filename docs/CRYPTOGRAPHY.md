# Encryption design and limits

Haven integrates libsodium's existing public-key authenticated encryption construction (`crypto_box_easy`, X25519/XSalsa20-Poly1305). It does not introduce an encryption algorithm, implement Signal, or claim that its application protocol has been independently audited. It does not provide forward secrecy, post-compromise security, or post-quantum protection. These limitations are visible in the privacy information.

## Identity and trust

The browser creates an identity keypair and an independent random 256-bit local storage key. Only the public identity key is published. Each account has one active public-key record, protected by a partial unique index. Replacement requires account-password reauthentication, revokes the old key and notifies conversation partners. Existing private keys and history are not transferred.

A safety number hashes a domain-separated, canonically ordered list of both account IDs and public keys using libsodium's BLAKE2b API. Participants independently compare the entire displayed number in person or over an already trusted channel. A user must explicitly confirm this comparison before the client sends messages. Public-key equality is checked against the encrypted local pin, including key IDs. Any change disables sending until a fresh comparison. Server account names and TLS alone do not authenticate the human partner.

## Message envelopes

The client calls libsodium's box API with its private key and the verified peer public key. Each call uses a fresh random 192-bit nonce. The authenticated payload includes version, message UUID, conversation UUID, sender/recipient account IDs, both key-record IDs, text and sent time. After successful decryption the client validates every context field against the outer envelope. It never renders unauthenticated plaintext.

The server accepts a strict ciphertext-only schema, enforces conversation membership and bidirectional blocks in a transaction, and verifies that active key IDs belong to the participants. It cannot verify the message's cryptographic authentication tag: that is the recipient's responsibility. A unique message ID makes identical retries idempotent; a unique sender-key/recipient-key/nonce constraint rejects nonce reuse under a new ID. The client stores processed IDs and deletion tombstones to avoid redisplaying duplicates. This replay protection relies on retained browser state; clearing storage also clears replay memory and private keys.

## Local vault and history

A separate vault passphrase of at least 16 characters derives a wrapping key using Argon2id with a random 128-bit salt, 64 MiB memory, three iterations and the library's fixed algorithm identifier. The parameters are versioned and fixed rather than trusted from attacker-controlled records. XChaCha20-Poly1305 encrypts the vault, with the format and owner ID authenticated as additional data. Each record uses a fresh random 192-bit nonce.

The encrypted vault contains the private identity key and the random storage key. Message contents, their transport envelopes and verification pins are encrypted independently under the storage key before IndexedDB writes. Identifiers, timestamps, public conversation metadata and deletion markers are not hidden from someone inspecting browser storage. No private key or vault passphrase is transmitted to the backend. Decrypted contents exist in memory while unlocked. Explicit lock, logout and page hiding through `pagehide` clear active UI state and best-effort zero typed key buffers; JavaScript engines cannot promise erasure of every string or garbage-collected copy. An inactivity timer locks after 15 minutes, subject to browser scheduling.

## Recovery, deletion and threats

Account passwords cannot recover the vault. Email verification and password recovery are unavailable in the current username/password mode. Storage clearing, loss of the vault passphrase or device loss can permanently destroy history. Replacing an identity does not decrypt earlier ciphertext addressed to the old key. Locally retained history remains independently encrypted.

The server observes participants, timing, public keys, delivery/read metadata when enabled, and ciphertext. Network intermediaries observe connection metadata. Endpoint malware, malicious extensions, XSS, compromised frontend delivery, and a user falsely confirming verification are outside the encryption guarantees. CSP, dependency control and safe text rendering reduce some implementation risks but cannot eliminate compromised endpoints.

No attachments, QR scanning, clipboard access, file export or silent backup are implemented. A future backup design must export only a versioned authenticated encrypted vault/history package after explicit consent, with independently reviewed recovery and device-transfer behavior.
