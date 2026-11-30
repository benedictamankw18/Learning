<?php

// fixerMarker: 2026-11-29 material-preview-libreoffice
// fixerMarker: 2026-11-30 pdf-signed-preview

namespace App\Services;

/**
 * Server-side Office document and PDF preview conversion.
 *
 * Preview PDFs are stored in a private cache outside uploads and are only
 * reachable through short-lived HMAC-signed URLs. LibreOffice is serialized
 * with flock so the small VM never runs several conversions at once.
 */
final class MaterialPreviewService
{
    private const OFFICE_EXTENSIONS = ['doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'];
    private const PDF_EXTENSIONS = ['pdf'];
    private const DEFAULT_MAX_BYTES = 26214400;   // 25 MB
    private const DEFAULT_TIMEOUT_SECONDS = 60;
    private const DEFAULT_TOKEN_TTL_SECONDS = 300;
    private const DEFAULT_RETRY_SECONDS = 900;
    private const SIGNING_CONTEXT = 'learning-lms/material-preview/v1';

    private string $uploadRoot;
    private string $cacheRoot;
    private string $lockPath;
    private string $sofficeBinary;

    public function __construct()
    {
        $projectApiRoot = dirname(__DIR__, 2);
        $this->uploadRoot = $projectApiRoot . DIRECTORY_SEPARATOR . 'uploads';
        $this->cacheRoot = $this->env('MATERIAL_PREVIEW_CACHE_DIR', $projectApiRoot . DIRECTORY_SEPARATOR . 'material-preview-cache');
        $this->lockPath = $this->cacheRoot . DIRECTORY_SEPARATOR . 'conversion.lock';
        $this->sofficeBinary = $this->env('MATERIAL_PREVIEW_SOFFICE_BIN', 'soffice');
    }

    /**
     * Whether a material is an Office document that LibreOffice can convert.
     */
    public function isOfficeMaterial(array $material): bool
    {
        return in_array($this->materialExtension($material), self::OFFICE_EXTENSIONS, true);
    }

    /**
     * Whether a material is already a PDF and can be cached without conversion.
     */
    public function isPdfMaterial(array $material): bool
    {
        return in_array($this->materialExtension($material), self::PDF_EXTENSIONS, true);
    }

    /**
     * Whether the prepare endpoint can provide a private signed PDF preview.
     */
    public function isPreviewableMaterial(array $material): bool
    {
        return $this->isOfficeMaterial($material) || $this->isPdfMaterial($material);
    }

    /**
     * The stored path carries the real extension; the display name is only a
     * fallback for older rows. Link-only materials have no file to preview.
     */
    private function materialExtension(array $material): string
    {
        if (!empty($material['external_link']) && empty($material['file_name']) && empty($material['file_path'])) {
            return '';
        }

        $source = (string) ($material['file_path'] ?? '');
        if ($source === '') {
            $source = (string) ($material['file_name'] ?? '');
        }

        return $this->extension($source);
    }

    /**
     * Resolve a stored upload path to a real file inside the uploads directory.
     */
    public function resolveSourcePath(?string $storedPath, int $institutionId): ?string
    {
        $value = trim((string) $storedPath);
        if ($value === '' || str_contains($value, "\0")) {
            return null;
        }

        if (preg_match('#^https?://#i', $value) === 1) {
            $path = parse_url($value, PHP_URL_PATH);
            if (!is_string($path) || $path === '') {
                return null;
            }
            $value = $path;
        }

        $value = str_replace('\\', '/', $value);
        $value = preg_replace('#^/api/upload/#i', '', $value) ?? $value;
        $value = preg_replace('#^/?uploads/#i', '', $value) ?? $value;
        $value = ltrim($value, '/');

        if ($value === '') {
            return null;
        }

        $segments = explode('/', $value);
        foreach ($segments as $segment) {
            if ($segment === '' || $segment === '.' || $segment === '..') {
                return null;
            }
        }

        // A tenant-scoped path must belong to the material's institution.
        if (ctype_digit($segments[0]) && (int) $segments[0] !== $institutionId) {
            return null;
        }

        $base = realpath($this->uploadRoot);
        if ($base === false) {
            return null;
        }

        $candidate = realpath($base . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $value));
        if ($candidate === false || !is_file($candidate)) {
            return null;
        }

        $prefix = rtrim($base, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR;
        if (!str_starts_with($candidate, $prefix)) {
            return null;
        }

        return $candidate;
    }

    /**
     * Guard against processing an unexpectedly large untrusted document.
     */
    public function isSourceWithinLimit(string $sourcePath): bool
    {
        $size = @filesize($sourcePath);
        if ($size === false || $size <= 0) {
            return false;
        }

        return $size <= $this->maxBytes();
    }

    /**
     * Content hash used both for cache invalidation and the cache filename.
     */
    public function sourceFingerprint(string $sourcePath): ?string
    {
        if (!$this->isSourceWithinLimit($sourcePath)) {
            return null;
        }

        $hash = @hash_file('sha256', $sourcePath);
        return is_string($hash) && $hash !== '' ? $hash : null;
    }

    public function cacheRelativePath(int $institutionId, int $materialId, string $fingerprint): string
    {
        return $institutionId . '/' . $materialId . '/' . $fingerprint . '.pdf';
    }

    /**
     * A cached path is usable only when it is the expected path and is a real
     * PDF inside the private cache.
     */
    public function isCacheUsable(?string $relativePath, string $expectedRelativePath): bool
    {
        if (!is_string($relativePath) || $relativePath === '' || !hash_equals($expectedRelativePath, $relativePath)) {
            return false;
        }

        $absolute = $this->resolveCachePath($relativePath);
        if ($absolute === null || !is_file($absolute)) {
            return false;
        }

        return $this->looksLikePdf($absolute);
    }

    /**
     * Convert and atomically publish a cached PDF. Callers hold an authorization
     * check; this method only protects the filesystem and converter invocation.
     */
    public function ensureConverted(string $sourcePath, string $relativeTarget): bool
    {
        if (!$this->isSourceWithinLimit($sourcePath)) {
            return false;
        }

        if (!$this->ensureCacheDirectory()) {
            return false;
        }

        $lock = @fopen($this->lockPath, 'c');
        if ($lock === false) {
            return false;
        }

        if (!flock($lock, LOCK_EX)) {
            fclose($lock);
            return false;
        }

        $temporaryDirectory = '';
        try {
            $target = $this->resolveCachePath($relativeTarget, true);
            if ($target === null) {
                return false;
            }

            // Another request may have completed while we waited for the lock.
            if (is_file($target) && $this->looksLikePdf($target)) {
                return true;
            }

            $temporaryDirectory = sys_get_temp_dir()
                . DIRECTORY_SEPARATOR . 'lms-material-preview-' . bin2hex(random_bytes(8));
            if (!mkdir($temporaryDirectory, 0700, true)) {
                return false;
            }

            $profileDirectory = $temporaryDirectory . DIRECTORY_SEPARATOR . 'lo-profile';
            $this->writeMacroPolicy($profileDirectory);

            $command = $this->conversionCommand($sourcePath, $temporaryDirectory, $profileDirectory);
            $descriptors = [
                0 => ['pipe', 'r'],
                1 => ['pipe', 'w'],
                2 => ['pipe', 'w'],
            ];

            $process = proc_open($command, $descriptors, $pipes);
            if (!is_resource($process)) {
                return false;
            }

            fclose($pipes[0]);
            stream_set_blocking($pipes[1], false);
            stream_set_blocking($pipes[2], false);

            $stdout = '';
            $stderr = '';
            $timedOut = false;
            $deadline = microtime(true) + $this->timeoutSeconds();

            while (true) {
                $status = proc_get_status($process);
                $stdout .= (string) stream_get_contents($pipes[1]);
                $stderr .= (string) stream_get_contents($pipes[2]);

                if (!$status['running']) {
                    break;
                }

                if (microtime(true) >= $deadline) {
                    $timedOut = true;
                    proc_terminate($process, 9);
                    break;
                }

                usleep(100000);
            }

            $stdout .= (string) stream_get_contents($pipes[1]);
            $stderr .= (string) stream_get_contents($pipes[2]);
            fclose($pipes[1]);
            fclose($pipes[2]);
            $exitCode = proc_close($process);

            if ($timedOut || $exitCode !== 0) {
                error_log(
                    'Material preview conversion failed'
                    . ($timedOut ? ' (timeout)' : ' (exit ' . $exitCode . ')')
                    . ': ' . substr(trim($stderr . ' ' . $stdout), 0, 1000)
                );
                return false;
            }

            $generated = $this->findGeneratedPdf($temporaryDirectory, $sourcePath);
            if ($generated === null || !$this->looksLikePdf($generated)) {
                error_log('Material preview conversion produced no usable PDF: ' . substr(trim($stderr), 0, 1000));
                return false;
            }

            $targetDirectory = dirname($target);
            if (!is_dir($targetDirectory) && !mkdir($targetDirectory, 0750, true) && !is_dir($targetDirectory)) {
                return false;
            }

            $temporaryTarget = $target . '.tmp.' . bin2hex(random_bytes(4));
            if (!rename($generated, $temporaryTarget)) {
                return false;
            }
            @chmod($temporaryTarget, 0640);

            if (!rename($temporaryTarget, $target)) {
                @unlink($temporaryTarget);
                return false;
            }

            return true;
        } catch (\Throwable $exception) {
            error_log('Material preview conversion exception: ' . $exception->getMessage());
            return false;
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
            if ($temporaryDirectory !== '') {
                $this->deleteDirectory($temporaryDirectory);
            }
        }
    }

    /**
     * Cache an uploaded PDF without invoking LibreOffice. The source is still
     * validated and copied atomically into the same private cache layout.
     */
    public function ensureCachedPdf(string $sourcePath, string $relativeTarget): bool
    {
        if (!$this->isSourceWithinLimit($sourcePath) || !$this->looksLikePdf($sourcePath)) {
            return false;
        }

        if (!$this->ensureCacheDirectory()) {
            return false;
        }

        $lock = @fopen($this->lockPath, 'c');
        if ($lock === false) {
            return false;
        }

        if (!flock($lock, LOCK_EX)) {
            fclose($lock);
            return false;
        }

        try {
            $target = $this->resolveCachePath($relativeTarget, true);
            if ($target === null) {
                return false;
            }

            // Another request may have completed while we waited for the lock.
            if (is_file($target) && $this->looksLikePdf($target)) {
                return true;
            }

            $targetDirectory = dirname($target);
            if (!is_dir($targetDirectory) && !mkdir($targetDirectory, 0750, true) && !is_dir($targetDirectory)) {
                return false;
            }

            $temporaryTarget = $target . '.tmp.' . bin2hex(random_bytes(4));
            if (!@copy($sourcePath, $temporaryTarget)) {
                return false;
            }

            if (!$this->looksLikePdf($temporaryTarget)) {
                @unlink($temporaryTarget);
                return false;
            }

            @chmod($temporaryTarget, 0640);
            if (!rename($temporaryTarget, $target)) {
                @unlink($temporaryTarget);
                return false;
            }

            return true;
        } catch (\Throwable $exception) {
            error_log('Material preview PDF cache exception: ' . $exception->getMessage());
            return false;
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    /**
     * Resolve a private cache path with traversal and containment checks.
     */
    public function resolveCachePath(string $relativePath, bool $allowMissing = false): ?string
    {
        $relative = str_replace('\\', '/', trim($relativePath));
        if ($relative === '' || str_contains($relative, "\0")) {
            return null;
        }

        $relative = ltrim($relative, '/');
        foreach (explode('/', $relative) as $segment) {
            if ($segment === '' || $segment === '.' || $segment === '..') {
                return null;
            }
        }

        if (!$this->ensureCacheDirectory()) {
            return null;
        }

        $base = realpath($this->cacheRoot);
        if ($base === false) {
            return null;
        }

        $candidate = realpath($base . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $relative));
        if ($candidate === false) {
            if (!$allowMissing) {
                return null;
            }

            $candidate = $base . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $relative);
        }

        $prefix = rtrim($base, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR;
        if (!str_starts_with($candidate, $prefix)) {
            return null;
        }

        return $candidate;
    }

    /**
     * Remove any cached PDF for this material after a replacement or deletion.
     */
    public function invalidate(array $material): void
    {
        $relativePath = (string) ($material['preview_pdf_path'] ?? '');
        if ($relativePath !== '') {
            $absolute = $this->resolveCachePath($relativePath);
            if ($absolute !== null && is_file($absolute)) {
                @unlink($absolute);
            }
        }

        $institutionId = (int) ($material['institution_id'] ?? 0);
        $materialId = (int) ($material['material_id'] ?? 0);
        if ($institutionId <= 0 || $materialId <= 0) {
            return;
        }

        $directory = $this->cacheRoot
            . DIRECTORY_SEPARATOR . $institutionId
            . DIRECTORY_SEPARATOR . $materialId;
        $realDirectory = realpath($directory);
        $base = realpath($this->cacheRoot);

        if ($base !== false && $realDirectory !== false) {
            $prefix = rtrim($base, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR;
            if (str_starts_with($realDirectory, $prefix)) {
                $this->deleteDirectory($realDirectory);
            }
        }
    }

    public function isRecentAttempt(?string $attemptedAt): bool
    {
        if (!is_string($attemptedAt) || trim($attemptedAt) === '') {
            return false;
        }

        $timestamp = strtotime($attemptedAt);
        if ($timestamp === false) {
            return false;
        }

        return (time() - $timestamp) < $this->retrySeconds();
    }

    /**
     * Build the short-lived iframe URL. Iframes cannot send the JWT header, so
     * the token is carried in the query string and HMAC-signed with JWT_SECRET.
     *
     * @return array{preview_pdf_url:string,expires_at:int}
     */
    public function signedPreviewUrl(
        int $materialId,
        int $courseId,
        int $userId,
        int $institutionId,
        string $relativePath
    ): array {
        $expiresAt = time() + $this->tokenTtlSeconds();
        $claims = [
            'material_id' => $materialId,
            'course_id' => $courseId,
            'user_id' => $userId,
            'institution_id' => $institutionId,
            'path' => $relativePath,
            'exp' => $expiresAt,
        ];

        $encoded = $this->base64UrlEncode((string) json_encode($claims, JSON_UNESCAPED_SLASHES));
        $signature = $this->base64UrlEncode(hash_hmac('sha256', $encoded, $this->signingKey(), true));
        $token = $encoded . '.' . $signature;

        return [
            'preview_pdf_url' => $this->apiBaseUrl() . '/api/materials/' . $materialId . '/preview.pdf?token=' . rawurlencode($token),
            'expires_at' => $expiresAt,
        ];
    }

    /**
     * Verify signature, expiry, and claim shape. Binding to the material is done
     * by tokenMatches() after loading the current database row.
     */
    public function verifyToken(string $token): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2 || $parts[0] === '' || $parts[1] === '') {
            return null;
        }

        $expected = $this->base64UrlEncode(hash_hmac('sha256', $parts[0], $this->signingKey(), true));
        if (!hash_equals($expected, $parts[1])) {
            return null;
        }

        $json = $this->base64UrlDecode($parts[0]);
        if ($json === null) {
            return null;
        }

        $claims = json_decode($json, true);
        if (!is_array($claims)) {
            return null;
        }

        foreach (['material_id', 'course_id', 'user_id', 'institution_id', 'exp'] as $key) {
            if (!isset($claims[$key]) || !is_int($claims[$key]) || $claims[$key] <= 0) {
                return null;
            }
        }

        if (!isset($claims['path']) || !is_string($claims['path']) || $claims['path'] === '') {
            return null;
        }

        if ((int) $claims['exp'] <= time()) {
            return null;
        }

        return $claims;
    }

    public function tokenMatches(array $claims, int $materialId, int $courseId, int $institutionId, string $relativePath): bool
    {
        return (int) ($claims['material_id'] ?? 0) === $materialId
            && (int) ($claims['course_id'] ?? 0) === $courseId
            && (int) ($claims['institution_id'] ?? 0) === $institutionId
            && hash_equals((string) ($claims['path'] ?? ''), $relativePath);
    }

    private function conversionCommand(string $sourcePath, string $outputDirectory, string $profileDirectory): array
    {
        $timeout = $this->timeoutSeconds();
        $arguments = [
            $this->sofficeBinary,
            '--headless',
            '--invisible',
            '--nologo',
            '--nodefault',
            '--norestore',
            '--nolockcheck',
            '--nofirststartwizard',
            '-env:UserInstallation=file://' . $this->profileUri($profileDirectory),
            '--convert-to',
            'pdf',
            '--outdir',
            $outputDirectory,
            $sourcePath,
        ];

        // Debian's coreutils timeout also kills LibreOffice helper processes if
        // the internal deadline path is not reached.
        if (is_executable('/usr/bin/timeout')) {
            array_unshift($arguments, '/usr/bin/timeout', '--kill-after=10s', (string) $timeout);
        }

        return $arguments;
    }

    private function writeMacroPolicy(string $profileDirectory): void
    {
        $userDirectory = $profileDirectory . DIRECTORY_SEPARATOR . 'user';
        if (!is_dir($userDirectory) && !mkdir($userDirectory, 0700, true) && !is_dir($userDirectory)) {
            return;
        }

        // MacroSecurityLevel 3 disables all macros for this throwaway profile.
        $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
  <item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="UseSystemFileDialog" oor:op="fuse"><value>false</value></prop></item>
</oor:items>
XML;

        @file_put_contents($userDirectory . DIRECTORY_SEPARATOR . 'registrymodifications.xcu', $xml);
    }

    private function findGeneratedPdf(string $directory, string $sourcePath): ?string
    {
        $expectedName = pathinfo($sourcePath, PATHINFO_FILENAME) . '.pdf';
        $files = glob($directory . DIRECTORY_SEPARATOR . '*.pdf') ?: [];
        if (empty($files)) {
            return null;
        }

        foreach ($files as $file) {
            if (strcasecmp(basename($file), $expectedName) === 0) {
                return $file;
            }
        }

        return $files[0];
    }

    private function looksLikePdf(string $path): bool
    {
        if (!is_file($path) || filesize($path) <= 5) {
            return false;
        }

        $handle = @fopen($path, 'rb');
        if ($handle === false) {
            return false;
        }

        $header = (string) fread($handle, 5);
        fclose($handle);

        return $header === '%PDF-';
    }

    private function ensureCacheDirectory(): bool
    {
        if (is_dir($this->cacheRoot)) {
            return true;
        }

        return mkdir($this->cacheRoot, 0750, true) || is_dir($this->cacheRoot);
    }

    private function deleteDirectory(string $directory): void
    {
        $entries = scandir($directory);
        if ($entries === false) {
            return;
        }

        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }

            $path = $directory . DIRECTORY_SEPARATOR . $entry;
            if (is_dir($path) && !is_link($path)) {
                $this->deleteDirectory($path);
                continue;
            }

            @unlink($path);
        }

        @rmdir($directory);
    }

    private function profileUri(string $profileDirectory): string
    {
        $path = str_replace('\\', '/', $profileDirectory);
        return str_starts_with($path, '/') ? $path : '/' . $path;
    }

    private function extension(string $path): string
    {
        $path = preg_replace('/[?#].*$/', '', $path) ?? $path;
        return strtolower((string) pathinfo($path, PATHINFO_EXTENSION));
    }

    private function apiBaseUrl(): string
    {
        $base = $this->env('APP_URL', '');
        if ($base === '') {
            $base = $this->env('API_URL', '');
        }

        if ($base === '') {
            $https = !empty($_SERVER['HTTPS']) && strtolower((string) $_SERVER['HTTPS']) !== 'off';
            $host = (string) ($_SERVER['HTTP_HOST'] ?? '');
            if ($host === '' || preg_match('/[^A-Za-z0-9.\-:]/', $host) === 1) {
                throw new \RuntimeException('Unable to determine the API origin for preview URLs.');
            }
            $base = ($https ? 'https://' : 'http://') . $host;
        }

        $base = rtrim($base, '/');
        if (preg_match('#^https?://#i', $base) !== 1) {
            throw new \RuntimeException('APP_URL must be an absolute http(s) URL for preview URLs.');
        }

        return $base;
    }

    private function signingKey(): string
    {
        $secret = $this->env('JWT_SECRET', '');
        if ($secret === '') {
            throw new \RuntimeException('JWT_SECRET is required for preview links.');
        }

        return hash_hmac('sha256', self::SIGNING_CONTEXT, $secret, true);
    }

    private function base64UrlEncode(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }

    private function base64UrlDecode(string $value): ?string
    {
        $remainder = strlen($value) % 4;
        if ($remainder > 0) {
            $value .= str_repeat('=', 4 - $remainder);
        }

        $decoded = base64_decode(strtr($value, '-_', '+/'), true);
        return $decoded === false ? null : $decoded;
    }

    private function env(string $key, string $default): string
    {
        foreach ([$_ENV ?? [], $_SERVER ?? []] as $source) {
            if (isset($source[$key]) && $source[$key] !== '') {
                return (string) $source[$key];
            }
        }

        $value = getenv($key);
        return $value !== false && $value !== '' ? $value : $default;
    }

    private function maxBytes(): int
    {
        $value = (int) $this->env('MATERIAL_PREVIEW_MAX_BYTES', (string) self::DEFAULT_MAX_BYTES);
        return $value > 0 ? $value : self::DEFAULT_MAX_BYTES;
    }

    private function timeoutSeconds(): int
    {
        $value = (int) $this->env('MATERIAL_PREVIEW_TIMEOUT_SECONDS', (string) self::DEFAULT_TIMEOUT_SECONDS);
        return $value > 0 ? $value : self::DEFAULT_TIMEOUT_SECONDS;
    }

    private function tokenTtlSeconds(): int
    {
        $value = (int) $this->env('MATERIAL_PREVIEW_TOKEN_TTL_SECONDS', (string) self::DEFAULT_TOKEN_TTL_SECONDS);
        return $value > 0 ? $value : self::DEFAULT_TOKEN_TTL_SECONDS;
    }

    private function retrySeconds(): int
    {
        $value = (int) $this->env('MATERIAL_PREVIEW_RETRY_SECONDS', (string) self::DEFAULT_RETRY_SECONDS);
        return $value >= 0 ? $value : self::DEFAULT_RETRY_SECONDS;
    }
}
