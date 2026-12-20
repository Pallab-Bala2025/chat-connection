CREATE UNIQUE INDEX invitations_one_pending_pair ON invitations ("pairKey") WHERE state = 'PENDING';
CREATE UNIQUE INDEX public_keys_one_active_identity ON user_public_keys ("userId") WHERE "revokedAt" IS NULL;
ALTER TABLE invitations ADD CONSTRAINT invitations_not_self CHECK ("senderId" <> "recipientId");
ALTER TABLE invitations ADD CONSTRAINT invitations_canonical_pair CHECK ("pairKey" = LEAST("senderId"::text, "recipientId"::text) || ':' || GREATEST("senderId"::text, "recipientId"::text));
ALTER TABLE blocked_users ADD CONSTRAINT blocks_not_self CHECK ("blockerId" <> "blockedId");
ALTER TABLE encrypted_messages ADD CONSTRAINT ciphertext_size CHECK (length(ciphertext) BETWEEN 24 AND 16000);
ALTER TABLE encrypted_messages ADD CONSTRAINT sender_key_fk FOREIGN KEY ("senderKeyId") REFERENCES user_public_keys(id) ON DELETE CASCADE;
ALTER TABLE encrypted_messages ADD CONSTRAINT recipient_key_fk FOREIGN KEY ("recipientKeyId") REFERENCES user_public_keys(id) ON DELETE CASCADE;

CREATE FUNCTION check_conversation_members() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid uuid; expected_pair text; actual_pair text; total integer;
BEGIN
  cid := COALESCE(NEW."conversationId", OLD."conversationId");
  SELECT "pairKey" INTO expected_pair FROM conversations WHERE id=cid;
  IF expected_pair IS NULL THEN RETURN NULL; END IF;
  SELECT count(*), string_agg("userId"::text, ':' ORDER BY "userId"::text) INTO total, actual_pair FROM conversation_members WHERE "conversationId"=cid;
  IF total <> 2 OR actual_pair <> expected_pair THEN RAISE EXCEPTION 'Conversation requires its two distinct members'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER enforce_conversation_members AFTER INSERT OR UPDATE OR DELETE ON conversation_members DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_conversation_members();
