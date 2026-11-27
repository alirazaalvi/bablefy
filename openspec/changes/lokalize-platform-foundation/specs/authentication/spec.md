## ADDED Requirements

### Requirement: AUTH-1 Email and password sign-up

The system SHALL register users with email and password and SHALL require email confirmation before a session is usable.

#### Scenario: Successful sign-up

- **WHEN** a visitor submits a valid unregistered email and a password of at least 8 characters
- **THEN** an account is created unconfirmed, a confirmation email is sent, and no authenticated session exists until the link is followed

#### Scenario: Duplicate email

- **WHEN** the email is already registered
- **THEN** the response does not reveal whether the email exists beyond a generic message

#### Scenario: Weak password

- **WHEN** the password is shorter than 8 characters
- **THEN** sign-up is rejected with a validation message and no account is created

### Requirement: AUTH-2 Sign-in

The system SHALL authenticate confirmed users with email and password.

#### Scenario: Valid credentials

- **WHEN** a confirmed user submits correct credentials
- **THEN** a session is created and they are redirected to the Dashboard

#### Scenario: Invalid credentials

- **WHEN** credentials are wrong
- **THEN** an error "Invalid email or password" is shown and no session is created

#### Scenario: Unconfirmed account

- **WHEN** an unconfirmed user signs in
- **THEN** sign-in is refused and a resend-confirmation option is offered

### Requirement: AUTH-3 Google sign-in

The system SHALL offer "Continue with Google" and SHALL create a profile on first use.

#### Scenario: First Google sign-in

- **WHEN** a new Google identity completes consent
- **THEN** a session exists and a `profiles` row exists with display name from the Google profile

#### Scenario: Consent cancelled

- **WHEN** the user cancels at Google
- **THEN** they return to /auth with no session and an informational message

### Requirement: AUTH-4 Route guarding

The system SHALL redirect unauthenticated visitors from every authenticated route to /auth and SHALL redirect authenticated users from /auth to the Dashboard.

#### Scenario: Unauthenticated deep link

- **WHEN** an unauthenticated visitor opens /strings
- **THEN** they are redirected to /auth and, after sign-in, returned to /strings

#### Scenario: Signed-in visits /auth

- **WHEN** an authenticated user opens /auth
- **THEN** they are redirected to /

### Requirement: AUTH-5 Password reset

The system SHALL let users reset a forgotten password via a single-use, time-limited emailed link and a reset page.

#### Scenario: Request reset

- **WHEN** a visitor submits any email on the forgot-password form
- **THEN** the response is identical whether or not the account exists, and an email is sent only if it exists

#### Scenario: Complete reset

- **WHEN** the user opens a valid link and submits a new password of at least 8 characters
- **THEN** the password changes, existing sessions are revoked, and they can sign in with the new password

#### Scenario: Expired or reused link

- **WHEN** the link is expired or already used
- **THEN** the page shows an error and offers to request a new link

### Requirement: AUTH-6 Profile and sign-out

The system SHALL let a signed-in user view their email, edit their display name (1–60 characters), and sign out.

#### Scenario: Edit display name

- **WHEN** the user saves a valid display name
- **THEN** `profiles.display_name` updates and the new name appears in team lists of their organizations

#### Scenario: Sign out

- **WHEN** the user chooses Sign out
- **THEN** the session ends, tenant caches are cleared, and /auth is shown

#### Scenario: Edit another profile denied

- **WHEN** a user attempts to update another user's profile row
- **THEN** the update is rejected

### Requirement: AUTH-7 Organization SSO

The system SHALL let an Owner configure SAML or OIDC SSO for an organization on the Enterprise plan, bound to one or more email domains, and SHALL sign in matching users through the identity provider.

#### Scenario: Configure SSO

- **GIVEN** an Owner of an Enterprise organization
- **WHEN** they submit a valid IdP metadata URL (SAML) or issuer, client id and secret (OIDC) with domain "acme.com"
- **THEN** an `sso_connections` row is stored, secrets are not returned by any read, and an audit entry is written

#### Scenario: SSO sign-in

- **GIVEN** an active connection for acme.com
- **WHEN** a user with an acme.com email starts SSO sign-in
- **THEN** they are authenticated by the IdP and gain membership with the connection's default role if none exists

#### Scenario: Non-enterprise denied

- **WHEN** an Owner of a Starter or Growth organization attempts configuration
- **THEN** it is rejected with a plan-upgrade message

#### Scenario: Enforce SSO

- **GIVEN** "require SSO" is enabled for acme.com
- **WHEN** an acme.com user attempts password sign-in
- **THEN** it is refused and they are directed to SSO
