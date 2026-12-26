# Changelog

## [0.1.1]

- Fixes the summary never being read from the prompt cache outside tests: Pi Roam's own summary was always used.

## [0.1.0]

- Compacts a session after a turn, or once it has been idle, above a context size; both per model.
- Reads the summary from the prompt cache while the conversation is in it.
