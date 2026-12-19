import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Blocks,
  Download,
  ShieldCheck,
  X,
} from "lucide-react";
import type { PendingInstall } from "../../types/extensions";
import {
  permissionDescriptor,
  requestedPermissions,
} from "../../services/extensions/extensionPermissions";

interface ExtensionPermissionDialogProps {
  pending: PendingInstall;
  onCancel: () => void;
  onConfirm: (grantedPermissions: string[]) => void;
}

export default function ExtensionPermissionDialog({
  pending,
  onCancel,
  onConfirm,
}: ExtensionPermissionDialogProps) {
  const requested = requestedPermissions(pending.manifest);
  const [granted, setGranted] = useState<string[]>(requested);

  useEffect(() => {
    setGranted(requestedPermissions(pending.manifest));
  }, [pending]);

  const isUpdate = Boolean(pending.existing);
  const displayName =
    pending.manifest.displayName || pending.manifest.name || pending.fileName;
  const dependencies = [
    ...Object.keys(pending.manifest.dependencies ?? {}),
    ...(pending.manifest.extensionDependencies ?? []),
  ];

  return (
    <div className="ext-modal-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="ext-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Install ${displayName}`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="ext-modal-header">
          <div className="ext-modal-title">
            <Blocks size={17} />
            <div>
              <h3>{isUpdate ? `Update ${displayName}` : `Install ${displayName}`}</h3>
              <span>
                {pending.manifest.publisher}.{pending.manifest.name} · v
                {pending.manifest.version}
                {isUpdate && pending.existing
                  ? ` (currently v${pending.existing.manifest.version})`
                  : ""}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="ext-icon-button"
            onClick={onCancel}
            aria-label="Cancel installation"
          >
            <X size={15} />
          </button>
        </div>

        <div className="ext-modal-body">
          <p className="ext-modal-description">
            {pending.manifest.description || "No description provided."}
          </p>

          {pending.warnings.length > 0 && (
            <div className="ext-warning-banner">
              <AlertTriangle size={14} />
              <div>
                {pending.warnings.map((warning) => (
                  <div key={warning}>{warning}</div>
                ))}
              </div>
            </div>
          )}

          <div className="ext-modal-section">
            <h4>
              <ShieldCheck size={13} /> Requested permissions
            </h4>
            {requested.length === 0 ? (
              <p className="ext-muted small">
                This extension does not request access to DevPilot APIs, the
                workspace or the terminal.
              </p>
            ) : (
              <>
                <p className="ext-muted small">
                  This extension will run in an isolated extension host. Grant only
                  the capabilities you trust it with.
                </p>
                <div className="ext-permission-list">
                  {requested.map((permission) => {
                    const descriptor = permissionDescriptor(permission);
                    return (
                      <label key={permission} className="ext-permission-row">
                        <input
                          type="checkbox"
                          checked={granted.includes(permission)}
                          onChange={(event) =>
                            setGranted((current) =>
                              event.target.checked
                                ? [...current, permission]
                                : current.filter((item) => item !== permission)
                            )
                          }
                        />
                        <span>
                          <strong>
                            {descriptor.label}
                            <span className={`ext-risk ${descriptor.risk}`}>
                              {descriptor.risk} risk
                            </span>
                          </strong>
                          <small>{descriptor.description}</small>
                          <code>{permission}</code>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {dependencies.length > 0 && (
            <div className="ext-modal-section">
              <h4>Extension dependencies</h4>
              <p className="ext-muted small">
                Required extensions may be installed automatically from Open VSX:
              </p>
              <div className="ext-tag-row">
                {dependencies.map((dependency) => (
                  <code key={dependency} className="ext-code-pill">
                    {dependency}
                  </code>
                ))}
              </div>
            </div>
          )}

          <div className="ext-modal-meta">
            <span>Source: {pending.source}</span>
            {pending.sha256 && <span>SHA-256: {pending.sha256.slice(0, 16)}…</span>}
          </div>
        </div>

        <div className="ext-modal-footer">
          <button type="button" className="ext-secondary-button" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="ext-primary-button"
            onClick={() => onConfirm(granted)}
          >
            <Download size={13} />
            {isUpdate ? "Install update" : "Install extension"}
          </button>
        </div>
      </div>
    </div>
  );
}
