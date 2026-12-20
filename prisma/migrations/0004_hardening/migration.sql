CREATE TABLE auth_throttles (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, "resetsAt" TIMESTAMP(3) NOT NULL);
CREATE INDEX auth_throttles_expiry ON auth_throttles ("resetsAt");
ALTER TABLE encrypted_messages ADD CONSTRAINT message_sender_membership FOREIGN KEY ("conversationId", "senderId") REFERENCES conversation_members("conversationId", "userId") ON DELETE CASCADE;
CREATE FUNCTION check_new_conversation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actual_pair text; total integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM conversations WHERE id=NEW.id) THEN RETURN NULL; END IF;
  SELECT count(*), string_agg("userId"::text, ':' ORDER BY "userId"::text) INTO total, actual_pair FROM conversation_members WHERE "conversationId"=NEW.id;
  IF total <> 2 OR actual_pair <> NEW."pairKey" THEN RAISE EXCEPTION 'Conversation requires its two distinct members'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER enforce_new_conversation AFTER INSERT ON conversations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_new_conversation();
