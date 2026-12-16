<?php
/**
 * Migration: Add room/message block moderation fields.
 * Run: php lms-api/migrations/add_chat_moderation_block_fields.php
 */
$possiblePaths = [__DIR__ . '/../.env', __DIR__ . '/../../.env', dirname(__DIR__, 2) . '/.env'];
foreach ($possiblePaths as $envPath) { if (file_exists($envPath)) { foreach (file($envPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) { $line=trim($line); if ($line===''||$line[0]==='#'||strpos($line,'=')===false) continue; [$k,$v]=explode('=',$line,2); $_ENV[trim($k)] = trim($v," \t\n\r\0\x0B\"'" ); } break; } }
$host=$_ENV['DB_HOST']??'127.0.0.1'; $port=(int)($_ENV['DB_PORT']??3306); $db=$_ENV['DB_NAME']??'lms_db'; $user=$_ENV['DB_USER']??'root'; $pass=str_replace(['"',"'"],'', (string)($_ENV['DB_PASS']??''));
$dsn = "mysql:host={$host};port={$port};dbname={$db};charset=utf8mb4";
try { $pdo=new PDO($dsn,$user,$pass,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]); echo "Connected\n"; } catch(Throwable $e){ $dsn="mysql:host={$host};dbname={$db};charset=utf8mb4"; $pdo=new PDO($dsn,$user,$pass,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]); echo "Connected (fallback)\n"; }
function hasCol(PDO $pdo,$table,$col){ $s=$pdo->prepare("SHOW COLUMNS FROM `$table` LIKE :c"); $s->execute(['c'=>$col]); return (bool)$s->fetch(PDO::FETCH_ASSOC); }
if(!hasCol($pdo,'chat_rooms','is_blocked')){ $pdo->exec("ALTER TABLE chat_rooms ADD COLUMN is_blocked TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active"); echo "chat_rooms.is_blocked added\n"; }
if(!hasCol($pdo,'chat_rooms','blocked_at')){ $pdo->exec("ALTER TABLE chat_rooms ADD COLUMN blocked_at DATETIME NULL AFTER is_blocked"); echo "chat_rooms.blocked_at added\n"; }
if(!hasCol($pdo,'chat_rooms','blocked_by')){ $pdo->exec("ALTER TABLE chat_rooms ADD COLUMN blocked_by INT(11) NULL AFTER blocked_at"); echo "chat_rooms.blocked_by added\n"; }
if(!hasCol($pdo,'chat_rooms','block_reason')){ $pdo->exec("ALTER TABLE chat_rooms ADD COLUMN block_reason VARCHAR(255) NULL AFTER blocked_by"); echo "chat_rooms.block_reason added\n"; }
if(!hasCol($pdo,'chat_messages','is_blocked')){ $pdo->exec("ALTER TABLE chat_messages ADD COLUMN is_blocked TINYINT(1) NOT NULL DEFAULT 0 AFTER deleted_at"); echo "chat_messages.is_blocked added\n"; }
if(!hasCol($pdo,'chat_messages','blocked_at')){ $pdo->exec("ALTER TABLE chat_messages ADD COLUMN blocked_at DATETIME NULL AFTER is_blocked"); echo "chat_messages.blocked_at added\n"; }
if(!hasCol($pdo,'chat_messages','blocked_by')){ $pdo->exec("ALTER TABLE chat_messages ADD COLUMN blocked_by INT(11) NULL AFTER blocked_at"); echo "chat_messages.blocked_by added\n"; }
echo "Done\n";
