# Test Plan — project-api

## Rejects requests without a token
@api
1. Call GET /api/projects without an Authorization header.
2. Assert the response status is 401 and the body is `{ error: "Unauthorized" }`.

## Logs in and rejects an invalid password
@api
1. Log in as alice@example.com with alice-pass-123.
2. Assert the response status is 200, the token is a non-empty string, and the user has email alice@example.com and role member.
3. Log in as alice@example.com with the wrong password.
4. Assert the response status is 401 and the body is `{ error: "Invalid credentials" }`.

## Creates a draft project owned by the member
@api
1. Log in as alice and create a project with a unique name.
2. Assert the response status is 201 and the project has the submitted name, ownerEmail alice@example.com, and status draft.
3. List projects as alice and assert the created project is included.
4. Delete the created project through the API.

## Isolates member projects and allows admin access
@api
1. Log in as alice and create a unique project.
2. As bob, GET the project and list projects; assert 403 for the project and that the list excludes it.
3. As alice, GET the project and list projects; assert 200 and that the list includes it.
4. As admin, GET the project and list projects; assert 200 and that the list includes it.
5. Delete the project as alice through the API.

## Moves a project from draft through active to archived
@api
1. Log in as alice and create a unique draft project.
2. PATCH status to active; assert 200 and returned status active.
3. PATCH status to archived; assert 200 and returned status archived.
4. GET the project and assert status archived.
5. Delete the project through the API.

## Rejects a draft to archived transition
@api
1. Log in as alice and create a unique draft project.
2. PATCH status directly to archived; assert 409 and `{ error: "Invalid transition" }`.
3. GET the project and assert status is still draft.
4. Delete the project through the API.

## Deletes own project and blocks another member
@api
1. Log in as alice and create a unique draft project.
2. As bob, DELETE the project; assert 403.
3. As alice, DELETE the project; assert 204.
4. As alice, GET the project; assert 404.
