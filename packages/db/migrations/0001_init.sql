-- 0001_init.sql
-- Chat şeması: kullanıcı, konuşma, üyelik, mesaj.
-- Sıralama konuşma başına `conversations.last_seq` ile üretilir.

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id uuid NOT NULL,
  display_name varchar(32) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX users_device_id_idx ON users (device_id);

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind varchar(8) NOT NULL CHECK (kind IN ('lobby', 'dm', 'group')),
  title varchar(64),
  last_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Tek bir lobby olabilir.
CREATE UNIQUE INDEX conversations_single_lobby_idx
  ON conversations (kind)
  WHERE kind = 'lobby';

CREATE TABLE conversation_members (
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  last_read_seq bigint NOT NULL DEFAULT 0,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX conversation_members_user_idx ON conversation_members (user_id);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  seq bigint NOT NULL,
  sender_id uuid NOT NULL REFERENCES users (id),
  client_msg_id uuid NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messages_conv_seq_key UNIQUE (conversation_id, seq),
  CONSTRAINT messages_conv_client_key UNIQUE (conversation_id, client_msg_id)
);

CREATE INDEX messages_conv_seq_desc_idx ON messages (conversation_id, seq DESC);

-- Sabit lobby.
INSERT INTO conversations (kind, title)
VALUES ('lobby', 'lobby')
ON CONFLICT DO NOTHING;
