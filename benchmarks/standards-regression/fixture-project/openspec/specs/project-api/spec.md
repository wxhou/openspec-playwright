# project-api Specification

## Purpose
Manage projects through an authenticated multi-role API.

## Requirements

### Requirement: Shows API health
The system SHALL expose a health endpoint.

#### Scenario: Health endpoint responds
- **WHEN** the client requests GET /health
- **THEN** the response status is 200 with `{ "ok": true }`
