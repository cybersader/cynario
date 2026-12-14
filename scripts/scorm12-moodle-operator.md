# Moodle SCORM 1.2 operator reproduction

Status in the conformance environment: **unexecuted**. Docker was unavailable, so no Moodle compatibility claim or launch proof was fabricated.

## Prerequisites

- Docker Engine with Compose v2
- At least 4 GiB free RAM and 5 GiB free disk
- No existing services on ports 8080 or 3306
- The generated package at `.scorm12-proof/scorm12-conformance-journey.scorm12.zip`

## Reproducible local stack

Create a temporary directory outside the repository and write this `compose.yaml`:

```yaml
services:
  db:
    image: mariadb:11.4
    environment:
      MARIADB_DATABASE: moodle
      MARIADB_USER: moodle
      MARIADB_PASSWORD: moodle-local-only
      MARIADB_ROOT_PASSWORD: moodle-root-local-only
    volumes:
      - db:/var/lib/mysql
    healthcheck:
      test: ['CMD', 'healthcheck.sh', '--connect', '--innodb_initialized']
      interval: 10s
      timeout: 5s
      retries: 20

  moodle:
    image: bitnami/moodle:4.5
    depends_on:
      db:
        condition: service_healthy
    ports:
      - '8080:8080'
    environment:
      MOODLE_DATABASE_TYPE: mariadb
      MOODLE_DATABASE_HOST: db
      MOODLE_DATABASE_PORT_NUMBER: 3306
      MOODLE_DATABASE_NAME: moodle
      MOODLE_DATABASE_USER: moodle
      MOODLE_DATABASE_PASSWORD: moodle-local-only
      MOODLE_USERNAME: admin
      MOODLE_PASSWORD: admin-local-only
      MOODLE_EMAIL: operator@example.invalid
      MOODLE_SITE_NAME: SCORM local conformance
      ALLOW_EMPTY_PASSWORD: 'no'
    volumes:
      - moodle:/bitnami/moodle
      - moodledata:/bitnami/moodledata

volumes:
  db:
  moodle:
  moodledata:
```

Run:

```bash
docker compose up -d
docker compose ps
```

Wait until `http://127.0.0.1:8080/` loads, then sign in as `admin` with `admin-local-only`.

## Import and launch

1. Create one course.
2. Turn editing on.
3. Add activity or resource → **SCORM package**.
4. Name it `Cynario SCORM 1.2 conformance journey`.
5. Upload `.scorm12-proof/scorm12-conformance-journey.scorm12.zip` unchanged.
6. Keep grading and attempt settings at defaults unless recording a deliberate variation.
7. Save and display.
8. Launch the package and complete this path:
   - Branch B
   - Continue to convergence
   - Enter an alias
   - Submit `operator-7`
   - Take once-only loop
   - Continue to slides
   - Next slide once to reveal Lookout, then twice more; confirm Continue to image appears only on the packaged final slide
   - Continue to image
   - Continue to video
   - Complete activity
9. Record Moodle's activity status, raw score, attempt duration, and any browser-console/LMS API errors.
10. Start a fresh attempt, reach the Loop Scene, choose **Save and exit**, relaunch, confirm exact resume, use Back, submit a different alias, and complete.

## Evidence to retain

- Exact ZIP SHA-256 from `.scorm12-proof/report.json`
- Moodle image digest (`docker image inspect`)
- Compose file
- Browser and Moodle/PHP logs
- Activity settings export or screenshots
- Attempt report showing status, score, and duration
- Any SCORM debugging output or error codes

## Teardown

```bash
docker compose down -v
```

This path is a reproducible operator recipe, not executed proof and not a vendor compatibility claim.
