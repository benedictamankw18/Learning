<?php
/**
 * Migration: Add messages_locked to institution_settings.
 * Run: php lms-api/migrations/add_messages_locked_to_institution_settings.php
 */
$possiblePaths = [__DIR__ . '/../.env', __DIR__ . '/../../.env', dirname(__DIR__, 2) . '/.env'];
foreach ($possiblePaths as $envPath) { if (file_exists($envPath)) { foreach (file($envPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) { $line=trim($line); if ($line===''||$line[0]==='#'||strpos($line,'=')===false) continue; [$k,$v]=explode('=',$line,2); $_ENV[trim($k)] = trim($v," \t\n\r\0\x0B\"'" ); } break; } }
$host=$_ENV['DB_HOST']??'127.0.0.1'; $port=(int)($_ENV['DB_PORT']??3306); $db=$_ENV['DB_NAME']??'lms_db'; $user=$_ENV['DB_USER']??'root'; $pass=str_replace(['"',"'"],'', (string)($_ENV['DB_PASS']??''));
$dsn = "mysql:host={$host};port={$port};dbname={$db};charset=utf8mb4";
try { $pdo=new PDO($dsn,$user,$pass,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]); echo "Connected\n"; } catch(Throwable $e){ echo "Using socket-less/default failed: {$e->getMessage()}\n"; $dsn="mysql:host={$host};dbname={$db};charset=utf8mb4"; $pdo=new PDO($dsn,$user,$pass,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]); }
$stmt=$pdo->prepare("SHOW COLUMNS FROM institution_settings LIKE 'messages_locked'");
$stmt->execute();
if(!$stmt->fetch(PDO::FETCH_ASSOC)){
  $pdo->exec("ALTER TABLE institution_settings ADD COLUMN messages_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER require_email_verification");
  echo "Added messages_locked\n";
} else { echo "messages_locked already exists\n"; }
echo "Done\n";
