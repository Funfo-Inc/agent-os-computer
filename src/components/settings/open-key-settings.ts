import { requestKeychainKey, settingsItemForKey } from "@/components/settings/keychain-providers";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";

/**
 * A key button's whole job: open the settings page that holds `key` (Providers
 * for a model key, Keychain for the rest) on that key.
 */
export function openKeySettings(workspaceSlug: string, key: string): void {
  requestKeychainKey(key);
  updateShellUrl(buildModuleUrl(workspaceSlug, "settings", settingsItemForKey(key)));
}
