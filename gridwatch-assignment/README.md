# GridWatch

GridWatch is a production-minded full-stack implementation of the take-home assessment for a real-time infrastructure anomaly detection platform. It is built with **React + Tailwind CSS**, **Node.js + TypeScript**, and **PostgreSQL**. The system ingests sensor batches durably, processes anomalies asynchronously, manages alerts with audit logging, detects silent sensors independently, and pushes live state changes to operators without polling.

## 1. Setup

### One-command boot

```bash
docker-compose up --build
```

### Services

- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:4000/api`
- PostgreSQL: `localhost:5432`

### Demo flow

1. Start the stack.
2. Open `http://localhost:5173`.
3. Pick a demo user from the dropdown.
4. The dashboard loads sensors visible to that user only.
5. Use the suppression form or alert actions directly in the UI.

### Useful VS Code commands

```bash
# from project root
docker-compose up --build

# stop
Ctrl + C

# restart clean
docker-compose down -v
docker-compose up --build
```

## 2. Architecture

### End-to-end flow

1. `POST /api/ingest` accepts up to 1000 readings and **stores them durably in PostgreSQL before responding**.
2. The ingest endpoint only writes the batch and readings, then returns `202 Accepted`. This keeps request latency low.
3. A background worker scans pending readings every second and runs:
   - Rule A: threshold breach
   - Rule B: rate-of-change against previous 3 readings
4. A second independent worker checks for silent sensors every 30 seconds for Rule C.
5. Each anomaly is stored first. Then an alert is created unless business logic marks it suppressed.
6. Sensor state updates write back to the `sensors` table.
7. PostgreSQL trigger `pg_notify` emits state changes.
8. Backend forwards those updates through Socket.IO to zone-scoped rooms.
9. Frontend receives push events and updates the dashboard without polling.

### Why this meets the assignment intent

- The ingest API is architecturally async and responds fast because it only does durable DB writes in the request path.
- Pattern absence detection is not tied to inbound traffic because it runs on its own schedule.
- Dashboard updates are push-based through sockets, not polling.

## 3. Schema Decisions

### Core tables

- `zones`: geographic ownership boundary.
- `users`: operators and supervisors.
- `user_zones`: many-to-many zone assignments.
- `sensors`: current state and last heartbeat per sensor.
- `sensor_rules`: per-sensor rule thresholds and severities.
- `ingest_batches`: records every ingest request for traceability.
- `readings`: durable store of raw telemetry and processing state.
- `anomalies`: one record per triggered rule.
- `alerts`: alert object and lifecycle state.
- `alert_transition_log`: append-only audit log for every transition.
- `suppressions`: maintenance windows.
- `escalation_log`: exactly-once escalation tracking.

### Indexing decisions

- `idx_readings_sensor_time(sensor_id, reading_timestamp DESC)` supports history queries and the previous-3-readings lookup.
- `idx_readings_processing_status(processing_status, created_at)` supports the worker scanning pending items quickly.
- `idx_alerts_zone_status(zone_id, status, created_at DESC)` supports zone-scoped alert views.
- `idx_suppressions_sensor_window(sensor_id, start_time, end_time)` supports suppression checks during anomaly creation.
- `idx_anomalies_sensor_created(sensor_id, created_at DESC)` helps recent anomaly lookup for silent-sensor deduping.

### Zone isolation at the data layer

The SQL queries themselves are zone-scoped. For non-supervisors, every sensor and alert query is constrained with a `zone_id = ANY($userZoneIds)` predicate in the repository-level SQL. This is stronger than hiding records in the UI, though a next-step production hardening would be PostgreSQL Row Level Security.

## 4. Real-Time Design

- PostgreSQL trigger emits `sensor_state_change` notifications whenever `status` or `last_seen_at` changes.
- Backend listens with `LISTEN/NOTIFY`.
- Socket.IO rooms are joined by zone ID.
- Operators only subscribe to rooms for their own zones.
- Supervisors join a global room and see all changes.

This design is simple, low-latency, and avoids frontend polling. It also keeps the source of truth in PostgreSQL, which the assignment explicitly requires.

## 5. API summary

### Ingest

`POST /api/ingest`

```json
{
  "readings": [
    {
      "sensor_id": "SENSOR-0001",
      "timestamp": "2026-03-28T12:00:00.000Z",
      "voltage": 265,
      "current": 11.2,
      "temperature": 92,
      "status_code": "OK"
    }
  ]
}
```

### Alerts

- `GET /api/alerts?status=open`
- `POST /api/alerts/:id/transition`

### Sensors

- `GET /api/sensors`
- `GET /api/sensors/:sensorKey/history?from=...&to=...&page=1`

### Suppressions

- `POST /api/suppressions`

### Auth model used for demo

This project uses a lightweight demo header:

```http
x-user-id: <seeded-user-id>
```

The frontend handles this automatically for demo users.

## 6. Seed data

The seed script creates:

- 3 zones
- 1000 sensors distributed across those zones
- 2 operators
- 1 supervisor
- 5000 processed historical readings over roughly 48 hours

To inspect seeded users manually:

```bash
curl http://localhost:4000/api/meta/seed-users
```

## 7. Handling choice: suppression created while an alert is already open

Decision: **existing open alerts stay open**. The new suppression only affects anomalies generated during the suppression window. This avoids retroactively changing already-issued incidents and keeps the audit story clean.

## 8. What I finished and what I cut

### Finished

- Durable ingest endpoint with async downstream processing
- PostgreSQL-backed reading storage
- Rule A threshold detection
- Rule B rate-of-change detection
- Rule C silent sensor detector running independently
- Alert creation
- Alert transitions with append-only audit log
- Auto-escalation loop with exactly-once guard via `alerts.escalated` and `escalation_log.alert_id UNIQUE`
- Zone-scoped alert and sensor queries
- Live sensor dashboard with push updates
- Sensor history endpoint with anomaly + alert linkage
- Suppression creation and suppression-aware anomaly/alert creation
- Docker Compose boot path
- Seed script and schema bootstrapping

### Cut / simplified

- No dedicated message broker or Redis layer
- No retry queue for failed processing beyond keeping failed rows durable and recoverable in `readings`
- No PostgreSQL RLS yet; zone isolation is implemented in the query layer
- No pagination UI on the frontend for alerts/history beyond backend support
- No login system; demo uses seeded user header instead
- No dedicated notification service beyond live socket updates

## 9. The three hardest problems

### 1) Fast ingest with durable writes
I chose to separate **persistence** from **anomaly processing**. The request path only inserts `ingest_batches` and `readings`, which means the API can respond quickly while still guaranteeing no data loss before returning.

### 2) Independent pattern-absence detection
Rule C cannot rely on new inbound readings. I solved it with a periodic worker that checks `last_seen_at` and creates a deduplicated `pattern_absence` anomaly if the sensor has been silent more than 2 minutes. This directly follows the assignment requirement.

### 3) Exactly-once escalation
A duplicate escalation is explicitly called a bug in the assignment. I used both a boolean `alerts.escalated` flag and a `UNIQUE(alert_id)` on `escalation_log` to make this robust even if the scheduler runs repeatedly.

## 10. Production gap

If I had a week instead of a day, the first upgrade would be:

**move the worker loops to a proper job system with Redis/BullMQ or Kafka-backed consumers and enable PostgreSQL Row Level Security.**

That would make the pipeline more horizontally scalable, improve retry semantics, and harden tenant isolation at the database level.

## 11. Benchmarks explanation

I did not add load tests, but the implementation is shaped toward the expected review benchmarks:

- `POST /ingest`: fast because it only validates and bulk-inserts.
- `GET /sensors/:id/history`: supported by `sensor_id + reading_timestamp` index.
- `GET /alerts`: supported by `zone_id + status + created_at` index.
- Dashboard updates: push-based via sockets and DB notifications.
- Escalation timer: 30-second worker cadence aligns with the tolerance window.
- Pattern absence: 30-second cadence catches silence within the allowed window.

## 12. File structure

```text
gridwatch-assignment/
├── backend/
├── frontend/
├── docker-compose.yml
├── schema.sql
└── README.md
```
