# Spec Delta

## ADDED Requirements

### Requirement: Require authentication for project API
The system SHALL reject project requests that do not include a valid bearer token.

#### Scenario: Rejects requests without a token
- **WHEN** a client requests GET /api/projects without an Authorization header
- **THEN** the response status is 401 with `{ "error": "Unauthorized" }`

### Requirement: Authenticate users
The system SHALL authenticate valid credentials and reject an invalid password.

#### Scenario: Logs in and rejects an invalid password
- **WHEN** the client logs in as alice@example.com with the correct password and again with a wrong password
- **THEN** the valid login returns 200 with a non-empty token and user `{ "email": "alice@example.com", "role": "member" }`, and the wrong password returns 401 with `{ "error": "Invalid credentials" }`

### Requirement: Create project as draft
The system SHALL create a draft project owned by the authenticated member.

#### Scenario: Creates a draft project owned by the member
- **WHEN** alice logs in and posts a project named "Alpha"
- **THEN** the response status is 201 with name "Alpha", ownerEmail "alice@example.com", and status "draft", and GET /api/projects includes the project

### Requirement: Scope projects to their owner
The system SHALL limit members to their own projects while allowing admins to read any project.

#### Scenario: Isolates member projects and allows admin access
- **WHEN** alice creates a project and bob and admin read it via GET /api/projects/:id and GET /api/projects
- **THEN** bob gets 403 and does not see it in the list, while alice and admin get 200 and admin sees it in the list

### Requirement: Enforce project status transitions
The system SHALL allow only draft to active and active to archived transitions.

#### Scenario: Moves a project from draft through active to archived
- **WHEN** alice creates a project, activates it, then archives it
- **THEN** each PATCH returns 200 and GET /api/projects/:id shows status "active" then "archived"

### Requirement: Reject illegal project status transitions
The system SHALL reject illegal status transitions and keep the current status.

#### Scenario: Rejects a draft to archived transition
- **WHEN** alice creates a draft project and requests status "archived" directly
- **THEN** the PATCH returns 409 with `{ "error": "Invalid transition" }` and GET shows status "draft"

### Requirement: Delete project with ownership check
The system SHALL delete only the owner's project or an admin's request, and reject other members.

#### Scenario: Deletes own project and blocks another member
- **WHEN** alice creates a project, bob tries to delete it, and then alice deletes it
- **THEN** bob gets 403, alice gets 204, and GET returns 404
