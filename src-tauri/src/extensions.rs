// Extension manager: validates VSIX packages, installs them into the app data
// directory, tracks installed metadata and exposes lifecycle commands. The
// extension host itself runs in the renderer's dedicated Web Worker and only
// receives code through `extensions_read_main`.

use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use semver::{Version, VersionReq};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Manager;
use zip::ZipArchive;

pub const IDE_VERSION: &str = "1.0.0";
pub const ALLOWED_PERMISSIONS: &[&str] = &[
    "commands.register",
    "commands.execute",
    "editor.read",
    "editor.write",
    "notifications.show",
    "terminal.run",
    "ui.register",
    "workspace.read",
    "workspace.write",
];

const MAX_FILES: usize = 4_000;
const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 250 * 1024 * 1024;
const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
const MAX_MAIN_BYTES: u64 = 4 * 1024 * 1024;

static STAGING_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionManifest {
    pub name: String,
    #[serde(default)]
    pub publisher: String,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    pub version: String,
    #[serde(default)]
    pub engines: HashMap<String, String>,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default)]
    pub activation_events: Vec<String>,
    #[serde(default)]
    pub main: Option<String>,
    #[serde(default = "empty_object")]
    pub contributes: serde_json::Value,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub dependencies: HashMap<String, String>,
    #[serde(default)]
    pub extension_dependencies: Vec<String>,
    #[serde(default)]
    pub icon: Option<String>,
}

fn empty_object() -> serde_json::Value {
    serde_json::json!({})
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledExtension {
    pub id: String,
    pub manifest: ExtensionManifest,
    pub enabled: bool,
    pub installed_at: u64,
    pub source: String,
    #[serde(default)]
    pub namespace: Option<String>,
    #[serde(default)]
    pub download_url: Option<String>,
    pub package_hash: String,
    #[serde(default)]
    pub granted_permissions: Vec<String>,
    #[serde(default = "empty_object")]
    pub settings: serde_json::Value,
    #[serde(default)]
    pub backup_versions: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectExtensionRequest {
    #[serde(default)]
    pub file_name: String,
    pub bytes: Vec<u8>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectedExtension {
    pub manifest: ExtensionManifest,
    pub sha256: String,
    pub warnings: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallExtensionRequest {
    #[serde(default)]
    pub file_name: String,
    pub bytes: Vec<u8>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub namespace: Option<String>,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub granted_permissions: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedInstallRequest {
    pub token: String,
    #[serde(default)]
    pub file_name: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub namespace: Option<String>,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub granted_permissions: Option<Vec<String>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionLogEntry {
    pub extension_id: String,
    pub timestamp: u64,
    pub level: String,
    pub message: String,
}

#[derive(Default, Serialize, Deserialize)]
struct ExtensionRegistry {
    #[serde(default = "default_registry_version")]
    version: u32,
    #[serde(default)]
    extensions: Vec<InstalledExtension>,
}

fn default_registry_version() -> u32 {
    1
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or_default()
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn validate_segment(value: &str, label: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err(format!("Invalid extension {label}."));
    }
    if !trimmed
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.')
    {
        return Err(format!(
            "Extension {label} may only contain letters, numbers, '.', '-' and '_'."
        ));
    }
    Ok(trimmed.to_ascii_lowercase())
}

fn extension_id_from(publisher: &str, name: &str) -> Result<String, String> {
    let publisher = validate_segment(publisher, "publisher")?;
    let name = validate_segment(name, "name")?;
    Ok(format!("{publisher}.{name}"))
}

fn validate_extension_id(id: &str) -> Result<String, String> {
    let trimmed = id.trim();
    let (publisher, name) = trimmed
        .split_once('.')
        .ok_or_else(|| "Extension id must look like publisher.name.".to_string())?;
    extension_id_from(publisher, name)
}

fn safe_relative_path(raw: &str) -> Result<PathBuf, String> {
    let normalized = raw.trim().replace('\\', "/");
    let normalized = normalized
        .strip_prefix("./")
        .unwrap_or(&normalized)
        .to_string();
    if normalized.is_empty() {
        return Err("Path is empty.".to_string());
    }
    let path = Path::new(&normalized);
    if path.is_absolute() {
        return Err(format!("Path '{raw}' must be relative."));
    }
    let mut safe = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(segment) => {
                let text = segment.to_string_lossy();
                if text.is_empty() || text == "." || text == ".." {
                    return Err(format!("Path '{raw}' contains an unsafe segment."));
                }
                safe.push(segment);
            }
            _ => return Err(format!("Path '{raw}' is not a safe relative path.")),
        }
    }
    if safe.as_os_str().is_empty() {
        return Err(format!("Path '{raw}' is empty."));
    }
    Ok(safe)
}

fn validate_manifest(manifest: &mut ExtensionManifest) -> Result<(), String> {
    let id = extension_id_from(&manifest.publisher, &manifest.name)?;
    let _ = id;
    if manifest.display_name.as_deref().unwrap_or("").trim().is_empty() {
        manifest.display_name = Some(manifest.name.clone());
    }
    Version::parse(manifest.version.trim())
        .map_err(|error| format!("Invalid extension version '{}': {error}", manifest.version))?;

    let unknown_permissions: Vec<String> = manifest
        .permissions
        .iter()
        .filter(|permission| !ALLOWED_PERMISSIONS.contains(&permission.as_str()))
        .cloned()
        .collect();
    if !unknown_permissions.is_empty() {
        return Err(format!(
            "Extension requests unsupported permissions: {}",
            unknown_permissions.join(", ")
        ));
    }
    let mut seen = std::collections::HashSet::new();
    manifest
        .permissions
        .retain(|permission| seen.insert(permission.clone()));

    if let Some(engine_req) = manifest.engines.get("devpilot") {
        let requirement = VersionReq::parse(engine_req.trim())
            .map_err(|error| format!("Invalid engine requirement '{engine_req}': {error}"))?;
        let ide_version = Version::parse(IDE_VERSION)
            .map_err(|error| format!("Invalid IDE version '{IDE_VERSION}': {error}"))?;
        if !requirement.matches(&ide_version) {
            return Err(format!(
                "Extension requires DevPilot {engine_req}, but this IDE is {IDE_VERSION}."
            ));
        }
    } else if let Some(vscode_req) = manifest.engines.get("vscode") {
        VersionReq::parse(vscode_req.trim())
            .map_err(|error| format!("Invalid vscode engine requirement '{vscode_req}': {error}"))?;
    } else {
        return Err(
            "Extension manifest must declare engines.devpilot or engines.vscode.".to_string(),
        );
    }

    if let Some(main) = manifest.main.as_deref() {
        let normalized = safe_relative_path(main)?;
        manifest.main = Some(normalized.to_string_lossy().replace('\\', "/"));
    }
    for dependency in manifest.dependencies.keys() {
        validate_extension_id(dependency)?;
    }
    for dependency in &manifest.extension_dependencies {
        validate_extension_id(dependency)?;
    }
    if !manifest.contributes.is_object() && !manifest.contributes.is_null() {
        return Err("Extension contributes must be an object.".to_string());
    }
    if manifest.contributes.is_null() {
        manifest.contributes = empty_object();
    }
    Ok(())
}

fn ensure_dirs(root: &Path) -> Result<(), String> {
    for dir in [
        root.join("extensions"),
        root.join("extension-data").join("logs"),
        root.join("extension-data").join("backups"),
        root.join("extension-cache"),
    ] {
        fs::create_dir_all(&dir)
            .map_err(|error| format!("Could not create {}: {error}", dir.display()))?;
    }
    Ok(())
}

fn registry_path(root: &Path) -> PathBuf {
    root.join("extension-data").join("registry.json")
}

fn load_registry(root: &Path) -> Result<ExtensionRegistry, String> {
    ensure_dirs(root)?;
    let path = registry_path(root);
    if !path.exists() {
        return Ok(ExtensionRegistry {
            version: default_registry_version(),
            extensions: Vec::new(),
        });
    }
    let text = fs::read_to_string(&path)
        .map_err(|error| format!("Could not read extension registry: {error}"))?;
    let mut registry: ExtensionRegistry = serde_json::from_str(&text)
        .map_err(|error| format!("Extension registry is corrupted: {error}"))?;
    if registry.version == 0 {
        registry.version = default_registry_version();
    }
    for extension in &mut registry.extensions {
        extension.backup_versions = list_backup_versions(root, &extension.id);
    }
    Ok(registry)
}

fn save_registry(root: &Path, registry: &ExtensionRegistry) -> Result<(), String> {
    ensure_dirs(root)?;
    let path = registry_path(root);
    let temp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(registry)
        .map_err(|error| format!("Could not serialize extension registry: {error}"))?;
    fs::write(&temp, json).map_err(|error| format!("Could not save extension registry: {error}"))?;
    if path.exists() {
        let _ = fs::remove_file(&path);
    }
    fs::rename(&temp, &path).map_err(|error| format!("Could not replace extension registry: {error}"))
}

fn backup_root(root: &Path, id: &str) -> PathBuf {
    root.join("extension-data").join("backups").join(id)
}

fn list_backup_versions(root: &Path, id: &str) -> Vec<String> {
    let mut versions = Vec::new();
    if let Ok(entries) = fs::read_dir(backup_root(root, id)) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                versions.push(entry.file_name().to_string_lossy().to_string());
            }
        }
    }
    versions.sort();
    versions
}


fn extract_vsix(bytes: &[u8], destination: &Path) -> Result<(), String> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|error| format!("Extension package is not a valid VSIX/ZIP archive: {error}"))?;
    if archive.len() > MAX_FILES {
        return Err("Extension package contains too many files.".to_string());
    }
    fs::create_dir_all(destination)
        .map_err(|error| format!("Could not create staging directory: {error}"))?;
    let mut total: u64 = 0;
    for index in 0..archive.len() {
        let mut file = archive
            .by_index(index)
            .map_err(|error| format!("Could not read extension package entry: {error}"))?;
        let raw_name = file.name().replace('\\', "/");
        if raw_name.ends_with('/') {
            let relative = safe_relative_path(raw_name.trim_end_matches('/'))?;
            fs::create_dir_all(destination.join(relative))
                .map_err(|error| format!("Could not create extension directory: {error}"))?;
            continue;
        }
        let relative = safe_relative_path(&raw_name)?;
        if let Some(mode) = file.unix_mode() {
            if mode & 0o170000 == 0o120000 {
                return Err(format!(
                    "Extension package entry '{raw_name}' is a symbolic link."
                ));
            }
        }
        let declared_size = file.size();
        let next_total = total.saturating_add(declared_size);
        if declared_size > MAX_FILE_BYTES || next_total > MAX_TOTAL_BYTES {
            return Err("Extension package is too large when extracted.".to_string());
        }
        let output = destination.join(relative);
        if let Some(parent) = output.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("Could not create extension directory: {error}"))?;
        }
        let mut out_file = fs::File::create(&output)
            .map_err(|error| format!("Could not write extension file: {error}"))?;
        let mut limited = (&mut file).take(MAX_FILE_BYTES + 1);
        let copied = std::io::copy(&mut limited, &mut out_file)
            .map_err(|error| format!("Could not extract extension file: {error}"))?;
        if copied > MAX_FILE_BYTES {
            return Err("Extension package entry exceeds the size limit.".to_string());
        }
        total = total.saturating_add(copied);
        if total > MAX_TOTAL_BYTES {
            return Err("Extension package is too large when extracted.".to_string());
        }
    }
    Ok(())
}

fn find_package_root(staging: &Path) -> Result<(PathBuf, ExtensionManifest), String> {
    let candidates = [
        staging.join("extension").join("package.json"),
        staging.join("package.json"),
        staging.join("package").join("package.json"),
    ];
    let manifest_path = candidates
        .iter()
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| "Extension package does not contain package.json.".to_string())?;
    let root = manifest_path
        .parent()
        .ok_or_else(|| "Invalid extension manifest location.".to_string())?
        .to_path_buf();
    let manifest_bytes = fs::read(manifest_path)
        .map_err(|error| format!("Could not read extension manifest: {error}"))?;
    if manifest_bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return Err("Extension manifest is too large.".to_string());
    }
    let manifest_text = String::from_utf8(manifest_bytes)
        .map_err(|_| "Extension manifest must be UTF-8 JSON.".to_string())?;
    let mut manifest: ExtensionManifest = serde_json::from_str(&manifest_text)
        .map_err(|error| format!("Invalid extension manifest: {error}"))?;
    validate_manifest(&mut manifest)?;
    if let Some(main) = manifest.main.as_deref() {
        let main_relative = safe_relative_path(main)?;
        let main_path = root.join(&main_relative);
        if !main_path.is_file() {
            return Err(format!(
                "Extension entry point '{}' does not exist in the package.",
                manifest.main.as_deref().unwrap_or("")
            ));
        }
        let canonical_root = fs::canonicalize(&root)
            .map_err(|error| format!("Invalid extension root: {error}"))?;
        let canonical_main = fs::canonicalize(&main_path)
            .map_err(|error| format!("Invalid extension entry point: {error}"))?;
        if !canonical_main.starts_with(&canonical_root) {
            return Err("Extension entry point escapes the package directory.".to_string());
        }
    }
    Ok((root, manifest))
}

fn create_staging_dir(root: &Path) -> Result<PathBuf, String> {
    let counter = STAGING_COUNTER.fetch_add(1, Ordering::SeqCst);
    let staging = root
        .join("extension-cache")
        .join(format!("staging-{}-{counter}", now_millis()));
    if staging.exists() {
        let _ = fs::remove_dir_all(&staging);
    }
    fs::create_dir_all(&staging)
        .map_err(|error| format!("Could not create extension cache staging: {error}"))?;
    Ok(staging)
}

fn inspect_vsix_in(root: &Path, bytes: &[u8]) -> Result<InspectedExtension, String> {
    ensure_dirs(root)?;
    let staging = create_staging_dir(root)?;
    let result = (|| -> Result<InspectedExtension, String> {
        extract_vsix(bytes, &staging)?;
        let (_package_root, manifest) = find_package_root(&staging)?;
        let mut warnings = Vec::new();
        if manifest.engines.contains_key("vscode") && !manifest.engines.contains_key("devpilot") {
            warnings.push(
                "This package targets VS Code rather than the DevPilot API. It may only expose compatible manifest contributions."
                    .to_string(),
            );
        }
        let dependencies_count =
            manifest.dependencies.len() + manifest.extension_dependencies.len();
        if dependencies_count > 0 {
            warnings.push(format!(
                "This extension declares {dependencies_count} extension dependenc{}.",
                if dependencies_count == 1 { "y" } else { "ies" }
            ));
        }
        Ok(InspectedExtension {
            manifest,
            sha256: sha256_hex(bytes),
            warnings,
        })
    })();
    let _ = fs::remove_dir_all(&staging);
    result
}

fn validate_granted_permissions(
    manifest: &ExtensionManifest,
    granted: &[String],
) -> Result<Vec<String>, String> {
    let mut allowed = std::collections::HashSet::new();
    for permission in granted {
        if !ALLOWED_PERMISSIONS.contains(&permission.as_str()) {
            return Err(format!("Unsupported permission '{permission}'."));
        }
        if !manifest.permissions.contains(permission) {
            return Err(format!(
                "Extension did not request permission '{permission}'."
            ));
        }
        allowed.insert(permission.clone());
    }
    Ok(manifest
        .permissions
        .iter()
        .filter(|permission| allowed.contains(*permission))
        .cloned()
        .collect())
}

fn append_log(root: &Path, id: &str, level: &str, message: &str) -> Result<(), String> {
    let safe_id: String = id
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let logs_dir = root.join("extension-data").join("logs");
    fs::create_dir_all(&logs_dir)
        .map_err(|error| format!("Could not create extension logs directory: {error}"))?;
    let log_path = logs_dir.join(format!("{safe_id}.jsonl"));
    let entry = ExtensionLogEntry {
        extension_id: id.to_string(),
        timestamp: now_millis(),
        level: level.to_string(),
        message: message.chars().take(4_000).collect(),
    };
    let line = serde_json::to_string(&entry)
        .map_err(|error| format!("Could not serialize extension log entry: {error}"))?;
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|error| format!("Could not open extension log file: {error}"))?;
    writeln!(file, "{line}").map_err(|error| format!("Could not write extension log: {error}"))
}

fn install_vsix_in(root: &Path, request: InstallExtensionRequest) -> Result<InstalledExtension, String> {
    ensure_dirs(root)?;
    let package_hash = sha256_hex(&request.bytes);
    let staging = create_staging_dir(root)?;
    let mut moved_staging = false;
    let result = (|| -> Result<InstalledExtension, String> {
        extract_vsix(&request.bytes, &staging)?;
        let (package_root, manifest) = find_package_root(&staging)?;
        let id = extension_id_from(&manifest.publisher, &manifest.name)?;

        let mut registry = load_registry(root)?;
        let existing_index = registry.extensions.iter().position(|item| item.id == id);
        let existing = existing_index.map(|index| registry.extensions[index].clone());

        let granted_permissions = match request.granted_permissions {
            Some(granted) => validate_granted_permissions(&manifest, &granted)?,
            None => manifest.permissions.clone(),
        };

        let target = root.join("extensions").join(&id);
        let backup_destination = if target.exists() {
            let old_version = existing
                .as_ref()
                .map(|item| item.manifest.version.clone())
                .unwrap_or_else(|| "unknown".to_string());
            let backup = backup_root(root, &id).join(&old_version);
            if backup.exists() {
                fs::remove_dir_all(&backup)
                    .map_err(|error| format!("Could not replace extension backup: {error}"))?;
            }
            fs::create_dir_all(backup_root(root, &id))
                .map_err(|error| format!("Could not create extension backup directory: {error}"))?;
            fs::rename(&target, &backup)
                .map_err(|error| format!("Could not back up existing extension: {error}"))?;
            Some(backup)
        } else {
            None
        };

        let moved = if package_root == staging {
            fs::rename(&staging, &target)
        } else {
            fs::rename(&package_root, &target)
        };
        if let Err(error) = moved {
            if let Some(backup) = &backup_destination {
                let _ = fs::rename(backup, &target);
            }
            return Err(format!("Could not place extension files: {error}"));
        }
        moved_staging = true;

        let installed_at = now_millis();
        let source = request
            .source
            .clone()
            .or_else(|| existing.as_ref().map(|item| item.source.clone()))
            .unwrap_or_else(|| "local".to_string());
        let namespace = request.namespace.clone().or_else(|| {
            existing
                .as_ref()
                .and_then(|item| item.namespace.clone())
        });
        let download_url = request
            .download_url
            .clone()
            .or_else(|| existing.as_ref().and_then(|item| item.download_url.clone()));

        let record = InstalledExtension {
            id: id.clone(),
            manifest,
            enabled: existing.as_ref().map(|item| item.enabled).unwrap_or(true),
            installed_at,
            source,
            namespace,
            download_url,
            package_hash,
            granted_permissions,
            settings: existing
                .as_ref()
                .map(|item| item.settings.clone())
                .unwrap_or_else(empty_object),
            backup_versions: list_backup_versions(root, &id),
        };

        if let Some(index) = existing_index {
            registry.extensions[index] = record.clone();
        } else {
            registry.extensions.push(record.clone());
        }
        save_registry(root, &registry)?;
        let _ = append_log(
            root,
            &id,
            "info",
            &format!(
                "Installed version {} from {}",
                record.manifest.version, record.source
            ),
        );
        Ok(record)
    })();
    if !moved_staging {
        let _ = fs::remove_dir_all(&staging);
    } else if staging.exists() {
        let _ = fs::remove_dir_all(&staging);
    }
    result
}

fn uninstall_in(root: &Path, id: &str) -> Result<(), String> {
    let id = validate_extension_id(id)?;
    let mut registry = load_registry(root)?;
    let index = registry
        .extensions
        .iter()
        .position(|item| item.id == id)
        .ok_or_else(|| format!("Extension '{id}' is not installed."))?;
    registry.extensions.remove(index);
    save_registry(root, &registry)?;

    let target = root.join("extensions").join(&id);
    if target.exists() {
        fs::remove_dir_all(&target)
            .map_err(|error| format!("Could not remove extension files: {error}"))?;
    }
    let backup = backup_root(root, &id);
    if backup.exists() {
        let _ = fs::remove_dir_all(&backup);
    }
    let log_path = root
        .join("extension-data")
        .join("logs")
        .join(format!("{id}.jsonl"));
    if log_path.exists() {
        let _ = fs::remove_file(log_path);
    }
    Ok(())
}

fn set_enabled_in(root: &Path, id: &str, enabled: bool) -> Result<InstalledExtension, String> {
    let id = validate_extension_id(id)?;
    let mut registry = load_registry(root)?;
    let extension = registry
        .extensions
        .iter_mut()
        .find(|item| item.id == id)
        .ok_or_else(|| format!("Extension '{id}' is not installed."))?;
    extension.enabled = enabled;
    let record = extension.clone();
    save_registry(root, &registry)?;
    let _ = append_log(
        root,
        &id,
        "info",
        if enabled {
            "Extension enabled"
        } else {
            "Extension disabled"
        },
    );
    Ok(record)
}

fn update_settings_in(
    root: &Path,
    id: &str,
    settings: serde_json::Value,
) -> Result<InstalledExtension, String> {
    let id = validate_extension_id(id)?;
    if !settings.is_object() {
        return Err("Extension settings must be a JSON object.".to_string());
    }
    let mut registry = load_registry(root)?;
    let extension = registry
        .extensions
        .iter_mut()
        .find(|item| item.id == id)
        .ok_or_else(|| format!("Extension '{id}' is not installed."))?;
    extension.settings = settings;
    let record = extension.clone();
    save_registry(root, &registry)?;
    Ok(record)
}

fn set_permissions_in(
    root: &Path,
    id: &str,
    permissions: Vec<String>,
) -> Result<InstalledExtension, String> {
    let id = validate_extension_id(id)?;
    let mut registry = load_registry(root)?;
    let extension = registry
        .extensions
        .iter_mut()
        .find(|item| item.id == id)
        .ok_or_else(|| format!("Extension '{id}' is not installed."))?;
    extension.granted_permissions = validate_granted_permissions(&extension.manifest, &permissions)?;
    let record = extension.clone();
    save_registry(root, &registry)?;
    let _ = append_log(
        root,
        &id,
        "info",
        &format!(
            "Permissions updated: {}",
            if record.granted_permissions.is_empty() {
                "(none)".to_string()
            } else {
                record.granted_permissions.join(", ")
            }
        ),
    );
    Ok(record)
}

fn read_main_in(root: &Path, id: &str) -> Result<String, String> {
    let id = validate_extension_id(id)?;
    let registry = load_registry(root)?;
    let record = registry
        .extensions
        .iter()
        .find(|item| item.id == id)
        .ok_or_else(|| format!("Extension '{id}' is not installed."))?;
    if !record.enabled {
        return Err(format!("Extension '{id}' is disabled."));
    }
    let main = record
        .manifest
        .main
        .as_deref()
        .ok_or_else(|| format!("Extension '{id}' does not declare a main entry point."))?;
    let root_dir = root.join("extensions").join(&id);
    let canonical_root = fs::canonicalize(&root_dir)
        .map_err(|error| format!("Extension directory is missing: {error}"))?;
    let main_relative = safe_relative_path(main)?;
    let main_path = root_dir.join(main_relative);
    let canonical_main = fs::canonicalize(&main_path)
        .map_err(|error| format!("Extension entry point is missing: {error}"))?;
    if !canonical_main.starts_with(&canonical_root) {
        return Err("Extension entry point escapes its installation directory.".to_string());
    }
    let metadata = fs::metadata(&canonical_main)
        .map_err(|error| format!("Could not inspect extension entry point: {error}"))?;
    if metadata.len() > MAX_MAIN_BYTES {
        return Err("Extension entry point is too large to load.".to_string());
    }
    fs::read_to_string(&canonical_main)
        .map_err(|error| format!("Could not read extension entry point: {error}"))
}

fn rollback_in(root: &Path, id: &str, version: &str) -> Result<InstalledExtension, String> {
    let id = validate_extension_id(id)?;
    let version_segment = validate_segment(version, "version")?;
    let mut registry = load_registry(root)?;
    let index = registry
        .extensions
        .iter()
        .position(|item| item.id == id)
        .ok_or_else(|| format!("Extension '{id}' is not installed."))?;
    let existing = registry.extensions[index].clone();
    let backup = backup_root(root, &id).join(&version_segment);
    if !backup.is_dir() {
        return Err(format!(
            "No backup for version '{version}' is available for extension '{id}'."
        ));
    }
    let target = root.join("extensions").join(&id);
    let current_backup = backup_root(root, &id).join(&existing.manifest.version);
    let temp = root
        .join("extension-cache")
        .join(format!("rollback-{id}-{}-{}", now_millis(), STAGING_COUNTER.fetch_add(1, Ordering::SeqCst)));

    if target.exists() {
        if current_backup.exists() && current_backup != backup {
            fs::remove_dir_all(&current_backup)
                .map_err(|error| format!("Could not replace rollback backup: {error}"))?;
        }
        fs::rename(&target, &temp)
            .map_err(|error| format!("Could not stage current extension version: {error}"))?;
    }
    if let Err(error) = fs::rename(&backup, &target) {
        if temp.exists() {
            let _ = fs::rename(&temp, &target);
        }
        return Err(format!("Could not restore extension backup: {error}"));
    }

    let manifest_result = (|| -> Result<ExtensionManifest, String> {
        let manifest_path = target.join("package.json");
        let text = fs::read_to_string(&manifest_path)
            .map_err(|error| format!("Could not read restored extension manifest: {error}"))?;
        let mut manifest: ExtensionManifest = serde_json::from_str(&text)
            .map_err(|error| format!("Restored extension manifest is invalid: {error}"))?;
        validate_manifest(&mut manifest)?;
        if let Some(main) = manifest.main.as_deref() {
            let main_relative = safe_relative_path(main)?;
            if !target.join(main_relative).is_file() {
                return Err("Restored extension entry point is missing.".to_string());
            }
        }
        Ok(manifest)
    })();
    let manifest = match manifest_result {
        Ok(manifest) => manifest,
        Err(error) => {
            let _ = fs::rename(&target, &backup);
            if temp.exists() {
                let _ = fs::rename(&temp, &target);
            }
            return Err(error);
        }
    };

    if temp.exists() {
        let has_existing_backup = current_backup.exists() && current_backup != backup;
        if has_existing_backup {
            let _ = fs::remove_dir_all(&temp);
        } else {
            let _ = fs::rename(&temp, &current_backup);
        }
    }
    if backup.exists() {
        let _ = fs::remove_dir_all(&backup);
    }

    let record = &mut registry.extensions[index];
    let manifest_sha = fs::read(target.join("package.json"))
        .map(|bytes| sha256_hex(&bytes))
        .unwrap_or_else(|_| record.package_hash.clone());
    record.manifest = manifest;
    record.package_hash = manifest_sha;
    record.granted_permissions = record
        .granted_permissions
        .iter()
        .filter(|permission| record.manifest.permissions.contains(permission))
        .cloned()
        .collect();
    record.backup_versions = list_backup_versions(root, &id);
    let result = record.clone();
    save_registry(root, &registry)?;
    let _ = append_log(
        root,
        &id,
        "info",
        &format!("Rolled back to version {}", result.manifest.version),
    );
    Ok(result)
}

fn list_installed_in(root: &Path) -> Result<Vec<InstalledExtension>, String> {
    let mut registry = load_registry(root)?;
    for extension in &mut registry.extensions {
        extension.backup_versions = list_backup_versions(root, &extension.id);
    }
    Ok(registry.extensions)
}

fn get_logs_in(
    root: &Path,
    id: &str,
    limit: Option<usize>,
) -> Result<Vec<ExtensionLogEntry>, String> {
    let id = validate_extension_id(id)?;
    let path = root
        .join("extension-data")
        .join("logs")
        .join(format!("{id}.jsonl"));
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text = fs::read_to_string(&path)
        .map_err(|error| format!("Could not read extension logs: {error}"))?;
    let mut entries: Vec<ExtensionLogEntry> = text
        .lines()
        .filter_map(|line| serde_json::from_str::<ExtensionLogEntry>(line).ok())
        .collect();
    let max = limit.unwrap_or(200).min(2_000);
    if entries.len() > max {
        entries = entries.split_off(entries.len() - max);
    }
    Ok(entries)
}

fn clear_logs_in(root: &Path, id: &str) -> Result<(), String> {
    let id = validate_extension_id(id)?;
    let path = root
        .join("extension-data")
        .join("logs")
        .join(format!("{id}.jsonl"));
    if path.exists() {
        fs::remove_file(path).map_err(|error| format!("Could not clear extension logs: {error}"))?;
    }
    Ok(())
}

fn extension_data_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|error| format!("Could not resolve application data directory: {error}"))
}

async fn run_blocking<T, F>(task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| format!("Extension task failed: {error}"))?
}

fn validate_stage_token(token: &str) -> Result<&str, String> {
    if token.len() != 32 || !token.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return Err("Invalid staged extension token.".to_string());
    }
    Ok(token)
}

fn staged_package_path(root: &Path, token: &str) -> Result<PathBuf, String> {
    let token = validate_stage_token(token)?;
    Ok(root
        .join("extension-cache")
        .join(format!("package-{token}.vsix")))
}

fn read_staged_package(root: &Path, token: &str) -> Result<Vec<u8>, String> {
    let path = staged_package_path(root, token)?;
    fs::read(&path).map_err(|error| {
        format!(
            "The staged extension package is no longer available. Download it again. ({error})"
        )
    })
}

#[tauri::command]
pub async fn extensions_stage_vsix(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let root = extension_data_root(&app)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected a raw VSIX payload.".to_string());
    };
    if bytes.is_empty() {
        return Err("The selected VSIX package is empty.".to_string());
    }
    if bytes.len() > 120 * 1024 * 1024 {
        return Err("The extension package is too large to install.".to_string());
    }
    let bytes = bytes.to_vec();
    run_blocking(move || {
        ensure_dirs(&root)?;
        let mut token_bytes = [0_u8; 16];
        getrandom::fill(&mut token_bytes)
            .map_err(|error| format!("Could not create a staging token: {error}"))?;
        let token = hex::encode(token_bytes);
        let path = staged_package_path(&root, &token)?;
        fs::write(&path, &bytes)
            .map_err(|error| format!("Could not stage the extension package: {error}"))?;
        Ok(token)
    })
    .await
}

#[tauri::command]
pub async fn extensions_inspect_staged(
    app: tauri::AppHandle,
    token: String,
) -> Result<InspectedExtension, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || {
        let bytes = read_staged_package(&root, &token)?;
        inspect_vsix_in(&root, &bytes)
    })
    .await
}

#[tauri::command]
pub async fn extensions_install_staged(
    app: tauri::AppHandle,
    request: StagedInstallRequest,
) -> Result<InstalledExtension, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || {
        let bytes = read_staged_package(&root, &request.token)?;
        let installed = install_vsix_in(
            &root,
            InstallExtensionRequest {
                file_name: request.file_name,
                bytes,
                source: request.source,
                namespace: request.namespace,
                download_url: request.download_url,
                granted_permissions: request.granted_permissions,
            },
        )?;
        if let Ok(path) = staged_package_path(&root, &request.token) {
            let _ = fs::remove_file(path);
        }
        Ok(installed)
    })
    .await
}

#[tauri::command]
pub async fn extensions_discard_staged(app: tauri::AppHandle, token: String) -> Result<(), String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || {
        let path = staged_package_path(&root, &token)?;
        if path.exists() {
            fs::remove_file(path)
                .map_err(|error| format!("Could not discard staged package: {error}"))?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn extensions_list(app: tauri::AppHandle) -> Result<Vec<InstalledExtension>, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || list_installed_in(&root)).await
}

#[tauri::command]
pub async fn extensions_inspect_vsix(
    app: tauri::AppHandle,
    request: InspectExtensionRequest,
) -> Result<InspectedExtension, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || {
        let _ = request.file_name.as_str();
        inspect_vsix_in(&root, &request.bytes)
    })
    .await
}

#[tauri::command]
pub async fn extensions_install_vsix(
    app: tauri::AppHandle,
    request: InstallExtensionRequest,
) -> Result<InstalledExtension, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || {
        let _ = request.file_name.as_str();
        install_vsix_in(&root, request)
    })
    .await
}

#[tauri::command]
pub async fn extensions_uninstall(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || uninstall_in(&root, &id)).await
}

#[tauri::command]
pub async fn extensions_set_enabled(
    app: tauri::AppHandle,
    id: String,
    enabled: bool,
) -> Result<InstalledExtension, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || set_enabled_in(&root, &id, enabled)).await
}

#[tauri::command]
pub async fn extensions_update_settings(
    app: tauri::AppHandle,
    id: String,
    settings: serde_json::Value,
) -> Result<InstalledExtension, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || update_settings_in(&root, &id, settings)).await
}

#[tauri::command]
pub async fn extensions_set_permissions(
    app: tauri::AppHandle,
    id: String,
    permissions: Vec<String>,
) -> Result<InstalledExtension, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || set_permissions_in(&root, &id, permissions)).await
}

#[tauri::command]
pub async fn extensions_read_main(app: tauri::AppHandle, id: String) -> Result<String, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || read_main_in(&root, &id)).await
}

#[tauri::command]
pub async fn extensions_rollback(
    app: tauri::AppHandle,
    id: String,
    version: String,
) -> Result<InstalledExtension, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || rollback_in(&root, &id, &version)).await
}

#[tauri::command]
pub async fn extensions_get_logs(
    app: tauri::AppHandle,
    id: String,
    limit: Option<usize>,
) -> Result<Vec<ExtensionLogEntry>, String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || get_logs_in(&root, &id, limit)).await
}

#[tauri::command]
pub async fn extensions_clear_logs(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || clear_logs_in(&root, &id)).await
}

#[tauri::command]
pub async fn extensions_log(
    app: tauri::AppHandle,
    id: String,
    level: String,
    message: String,
) -> Result<(), String> {
    let root = extension_data_root(&app)?;
    run_blocking(move || {
        ensure_dirs(&root)?;
        append_log(&root, &id, &level, &message)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "devpilot-ext-{label}-{}-{}",
            now_millis(),
            STAGING_COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn zip_bytes(entries: &[(&str, &str)]) -> Vec<u8> {
        let cursor = Cursor::new(Vec::new());
        let mut writer = zip::ZipWriter::new(cursor);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, content) in entries {
            writer.start_file(*name, options).unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    fn sample_manifest(version: &str, permissions: &[&str]) -> String {
        serde_json::json!({
            "name": "python-tools",
            "displayName": "Python Tools",
            "description": "Python development support for DevPilot",
            "version": version,
            "publisher": "DevPilot",
            "engines": { "devpilot": "^1.0.0" },
            "categories": ["Programming Languages"],
            "activationEvents": ["onLanguage:python"],
            "main": "./dist/extension.js",
            "contributes": {
                "commands": [{ "command": "python.runFile", "title": "Run Python File" }]
            },
            "permissions": permissions
        })
        .to_string()
    }

    fn sample_vsix(version: &str, permissions: &[&str]) -> Vec<u8> {
        let manifest = sample_manifest(version, permissions);
        zip_bytes(&[
            ("extension/package.json", &manifest),
            (
                "extension/dist/extension.js",
                "module.exports = { activate(api) { api.commands.registerCommand('python.runFile', () => 'ok'); } };",
            ),
        ])
    }

    #[test]
    fn installs_inspects_reads_and_uninstalls() {
        let root = temp_root("install");
        let bytes = sample_vsix("1.0.0", &["commands.register", "workspace.read"]);
        let inspected = inspect_vsix_in(&root, &bytes).unwrap();
        assert_eq!(inspected.manifest.name, "python-tools");
        assert_eq!(inspected.manifest.display_name.as_deref(), Some("Python Tools"));

        let record = install_vsix_in(
            &root,
            InstallExtensionRequest {
                file_name: "python-tools.vsix".to_string(),
                bytes: bytes.clone(),
                source: Some("vsix".to_string()),
                namespace: Some("devpilot".to_string()),
                download_url: None,
                granted_permissions: Some(vec!["commands.register".to_string()]),
            },
        )
        .unwrap();
        assert_eq!(record.id, "devpilot.python-tools");
        assert_eq!(record.granted_permissions, vec!["commands.register"]);
        assert!(root
            .join("extensions")
            .join("devpilot.python-tools")
            .join("dist")
            .join("extension.js")
            .is_file());
        let code = read_main_in(&root, &record.id).unwrap();
        assert!(code.contains("registerCommand"));

        let listed = list_installed_in(&root).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].manifest.version, "1.0.0");

        uninstall_in(&root, &record.id).unwrap();
        assert!(list_installed_in(&root).unwrap().is_empty());
        assert!(!root.join("extensions").join("devpilot.python-tools").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_path_traversal_and_incompatible_engine() {
        let root = temp_root("invalid");
        let manifest = sample_manifest("1.0.0", &[]);
        let traversal = zip_bytes(&[
            ("extension/package.json", &manifest),
            ("extension/../outside.txt", "nope"),
        ]);
        assert!(inspect_vsix_in(&root, &traversal).is_err());

        let incompatible = zip_bytes(&[(
            "package.json",
            &sample_manifest("1.0.0", &[])
                .replace("^1.0.0", "^9.0.0")
                .replace("\"./dist/extension.js\"", "null"),
        )]);
        assert!(inspect_vsix_in(&root, &incompatible).is_err());

        let marketplace_compatible = zip_bytes(&[(
            "package.json",
            &sample_manifest("1.0.0", &[])
                .replace("\"devpilot\":\"^1.0.0\"", "\"vscode\":\"^1.99.0\"")
                .replace("\"./dist/extension.js\"", "null"),
        )]);
        let inspected = inspect_vsix_in(&root, &marketplace_compatible).unwrap();
        assert_eq!(
            inspected.manifest.engines.get("vscode").map(String::as_str),
            Some("^1.99.0")
        );

        let bad_permission = zip_bytes(&[
            (
                "package.json",
                &sample_manifest("1.0.0", &["root.shell"]).replace("\"./dist/extension.js\"", "null"),
            ),
        ]);
        assert!(inspect_vsix_in(&root, &bad_permission).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn updates_keep_backup_and_roll_back() {
        let root = temp_root("rollback");
        for (version, marker) in [("1.0.0", "module.exports={activate(){return 'v1'}};"), ("1.1.0", "module.exports={activate(){return 'v2'}};")] {
            let manifest = sample_manifest(version, &[]);
            let bytes = zip_bytes(&[
                ("extension/package.json", &manifest),
                ("extension/dist/extension.js", marker),
            ]);
            let record = install_vsix_in(
                &root,
                InstallExtensionRequest {
                    file_name: "python-tools.vsix".to_string(),
                    bytes,
                    source: Some("vsix".to_string()),
                    namespace: None,
                    download_url: None,
                    granted_permissions: None,
                },
            )
            .unwrap();
            assert_eq!(record.manifest.version, version);
        }
        let listed = list_installed_in(&root).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].manifest.version, "1.1.0");
        assert!(listed[0].backup_versions.contains(&"1.0.0".to_string()));

        let rolled = rollback_in(&root, "devpilot.python-tools", "1.0.0").unwrap();
        assert_eq!(rolled.manifest.version, "1.0.0");
        assert!(rolled.backup_versions.contains(&"1.1.0".to_string()));
        assert!(read_main_in(&root, "devpilot.python-tools")
            .unwrap()
            .contains("v1"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn persists_settings_permissions_enable_state_and_logs() {
        let root = temp_root("state");
        let bytes = sample_vsix("1.0.0", &["commands.register", "workspace.read"]);
        install_vsix_in(
            &root,
            InstallExtensionRequest {
                file_name: "python-tools.vsix".to_string(),
                bytes,
                source: None,
                namespace: None,
                download_url: None,
                granted_permissions: Some(vec!["workspace.read".to_string()]),
            },
        )
        .unwrap();
        let id = "devpilot.python-tools";
        let settings = serde_json::json!({ "lintOnSave": true });
        let record = update_settings_in(&root, id, settings.clone()).unwrap();
        assert_eq!(record.settings, settings);
        let record = set_permissions_in(&root, id, vec!["commands.register".to_string()]).unwrap();
        assert_eq!(record.granted_permissions, vec!["commands.register"]);
        assert!(set_permissions_in(&root, id, vec!["editor.read".to_string()]).is_err());
        let record = set_enabled_in(&root, id, false).unwrap();
        assert!(!record.enabled);
        assert!(read_main_in(&root, id).is_err());

        clear_logs_in(&root, id).unwrap();
        append_log(&root, id, "info", "hello log").unwrap();
        let logs = get_logs_in(&root, id, Some(10)).unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].message, "hello log");
        clear_logs_in(&root, id).unwrap();
        assert!(get_logs_in(&root, id, None).unwrap().is_empty());
        let _ = fs::remove_dir_all(root);
    }
}
