# Changelog

All notable changes to this project will be documented in this file.

## [0.1.0]

### Added

- Bolna API credential (Bearer token authentication).
- Call resource: Create (place an outbound call), Stop (cancel a queued/scheduled call).
- Agent resource: Create, Get, List, Update, Delete, Stop Calls (cancel all queued calls for an agent).
- Executions resource: Get, Get Log, List (with Return All / Limit pagination).
- Bolna Trigger node: webhook receiver with optional status filter and shared-secret header verification.
