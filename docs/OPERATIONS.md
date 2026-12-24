# Running the platform

## What has to be running

| Part | Command | If it stops |
| --- | --- | --- |
| API | `npm start -w backend` or `npm run start:cluster -w backend` | Nobody can use the app |
| Worker | `node dist/src/workers/job-worker.js` (from `backend/`) | No reminders, push notifications, offer expiry or scheduled announcements |
| PostgreSQL 17 | your service | Everything stops |
| File store | the `STORAGE_LOCAL_DIR` folder | Résumés, letters and evidence can't be opened |

The API and the worker must see the **same** file store and use the same `INTEGRATION_ENCRYPTION_KEY`.

## Secrets you must not lose

- `INTEGRATION_ENCRYPTION_KEY` encrypts connected Gmail accounts. If it changes, staff reconnect Gmail.
- `VAPID_*` identifies push subscriptions. If it changes, everyone turns notifications on again.
- `JWT_ACCESS_SECRET` signs sign-ins. Changing it signs people out, which is also how to end every session in an emergency.

A backup does not contain them. Keep a copy in the college's password manager.

## Backup

```
npm run backup -w backend
npm run backup -w backend -- --keep 30
```

This writes `backup-<time>/` with `database.dump`, `files/` and `COMPLETE.json` into `BACKUP_DIR` (default `backend/backups`). It checks that the dump can be read, and only then removes old copies. A folder without `COMPLETE.json` is unfinished; don't use it.

- Run it every night with Task Scheduler or cron.
- Copy the result to another machine. A backup on the same disk doesn't survive the disk.
- It holds student records and résumés, so store it encrypted and limit who can open it.
- Set `PG_BIN_DIR` if `pg_dump` is not on the PATH, for example `C:\Program Files\PostgreSQL\17\bin`.
- With Docker, run `pg_dump` in the `db` container and copy the `storage` volume; the API image has no PostgreSQL tools.

## Restore

Restoring overwrites data, so it is done by hand. Always restore into a **new** database first.

1. Stop the API and the worker.
2. `createdb -U postgres etpo_restored`
3. `pg_restore -U postgres --no-owner --no-privileges --exit-on-error -d etpo_restored database.dump`
4. Copy `files/` to a new folder.
5. Point `DATABASE_URL` and `STORAGE_LOCAL_DIR` at them, then run `npm run prisma:deploy -w backend`.
6. Start the API and worker. Open a student profile, download a résumé, check a drive.
7. Keep the old database until you are sure.

Practise this once a term. A backup nobody has restored is only a hope.

## Two-step sign-in and lost phones

People turn it on under Account. Someone who loses their phone uses a recovery code. Without one, a platform administrator can reset it under Platform → Users, after checking who is asking. The reset is recorded and the person is told.

## When something breaks

- Platform → Errors groups crashes from the server, worker and browsers. Mark one as fixed; it opens again if it comes back.
- `SLOW_QUERY_MS=200` logs slow database queries.
- If PostgreSQL logs `PANIC`, let it finish its own recovery. Don't delete anything in its data folder. Check free disk and memory.

## Running the tests

`npm run test:fast -w backend` splits the suite to suit the free memory. The tests wipe `TEST_DATABASE_URL`, so never point it at real data.
