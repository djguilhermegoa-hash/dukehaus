-- Execute em um banco PostgreSQL privado. Não publique credenciais.
CREATE TABLE IF NOT EXISTS ticket_types (
 id uuid PRIMARY KEY, event_name text NOT NULL, name text NOT NULL,
 description text NOT NULL DEFAULT '', price_cents integer NOT NULL CHECK(price_cents>=0),
 credit_cents integer NOT NULL DEFAULT 0 CHECK(credit_cents>=0),
 capacity integer NOT NULL CHECK(capacity>0), starts_at timestamptz NOT NULL,
 valid_until timestamptz NOT NULL CHECK(valid_until>starts_at),
 sales_end timestamptz NOT NULL CHECK(sales_end<=valid_until), active boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS ticket_orders (
 id uuid PRIMARY KEY, ticket_token uuid UNIQUE NOT NULL, type_id uuid NOT NULL REFERENCES ticket_types(id),
 buyer_name text NOT NULL, whatsapp text NOT NULL, email text,
 snapshot jsonb NOT NULL, status text NOT NULL CHECK(status IN ('pending','paid','void')),
 payment_id text UNIQUE, pix_code text, pix_image text,
 created_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz
);
CREATE INDEX IF NOT EXISTS orders_type_status ON ticket_orders(type_id,status);
CREATE TABLE IF NOT EXISTS rate_limits (key text PRIMARY KEY, hits integer NOT NULL, expires_at timestamptz NOT NULL);
