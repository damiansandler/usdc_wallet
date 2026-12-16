-- How many requests each user has made in the current window, one row per user and rule.
-- In Postgres and not in memory: there may be several instances (ADR 0005). A row is reused when its
-- window ends, so the table never grows beyond the number of users.
CREATE TABLE rate_limits (
  user_id      text        NOT NULL,
  rule         text        NOT NULL,
  window_start timestamptz NOT NULL,
  hits         integer     NOT NULL,
  PRIMARY KEY (user_id, rule)
);
