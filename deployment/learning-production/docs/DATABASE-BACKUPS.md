# Database backups and maintenance

The superadmin Database Management page writes compressed MariaDB dumps to a
dedicated Docker volume mounted at `/var/www/html/database-backups`, outside
the API document root. The volume persists across API container rebuilds. Keep
a separate off-host copy for disaster recovery; this Docker volume is not a
substitute for the external backup share.

## Manual backups and restores

Use **Create Backup Now** to create a compressed SQL dump. Backups can be
downloaded or removed from the Recent Backups table. Restoring a saved or
uploaded SQL dump first creates a `pre-restore` safety dump. Before a restore,
the UI requires typing `RESTORE DATABASE`.

SQL imports accept `.sql` and `.sql.gz` files up to 100 MB. Larger backups
should be restored using the deployment procedure in `ubuntu/restore.sh`.

## Automatic backups

The schedule saved in the page supports up to 10 distinct daily times and uses
the API's `APP_TIMEZONE`. Use **Manage Scheduled Backups** to view, edit, add,
or remove configured times.
Docker Compose runs a dedicated backup-scheduler service in the API image.
It invokes the runner every minute, creates a backup once the configured time
is reached, then prunes backups older than the configured retention period.
Each configured time can run once per day. Recent Backups lists only completed
backup files; a completed scheduled dump appears there like any other backup.
Check scheduler logs with
`docker compose logs backup-scheduler` if a scheduled backup does not appear.
The runner is idempotent across multiple instances.

For a Linux non-Docker install, invoke the runner every minute using cron:

```cron
* * * * * cd /var/www/html/lms-api && php scripts/database_backup_scheduler.php >> /var/log/learning-db-backup.log 2>&1
```

For a Windows/XAMPP install, set `LMS_DATABASE_BACKUP_DIR` to a writable
absolute directory outside the web document root in the API `.env` (for
example, `%LOCALAPPDATA%\Learning\database-backups` using the expanded
absolute path), then create a Task Scheduler task to run every minute with
the action:

```text
Program: C:\xampp\php\php.exe
Arguments: C:\xampp\htdocs\Learning\lms-api\scripts\database_backup_scheduler.php
Start in: C:\xampp\htdocs\Learning\lms-api
```

Make sure `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASS`, and `MYSQLDUMP_PATH` (if the client is not on `PATH`) are available to the task,
or configured in the API `.env`.

## Destructive operations

Restore requires `RESTORE DATABASE`; cleaning logs requires `CLEAN LOGS`; reset
requires `RESET DATABASE`. Reset creates a `pre-reset` backup, clears
application data while preserving the schema, roles, permissions, settings,
and all superadmin accounts. Review and retain the generated safety backup
before resetting.

Optimize, compact, analyze, and repair operate on every base table in the
configured database. MariaDB `REPAIR TABLE` supports MyISAM/Aria engines, not
InnoDB; the UI reports these tables as unsupported and recommends Optimize
for an InnoDB table rebuild. Log cleanup deletes supported activity/log rows older
than 90 days and creates a pre-cleanup backup first.
