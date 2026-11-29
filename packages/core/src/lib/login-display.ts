import { readAppSetting, writeAppSetting } from "@ostiary/core/lib/app-settings";
import {
  DEFAULT_LOGIN_DISPLAY_SETTINGS,
  parseLoginDisplaySettings,
  type LoginDisplaySettings,
} from "@ostiary/core/lib/login-display-options";

const KEY = "login_display";

export async function loadLoginDisplaySettings(): Promise<LoginDisplaySettings> {
  return parseLoginDisplaySettings(await readAppSetting(KEY));
}

/** Read on each page request so a save in the admin app is visible in the auth app. */
export async function currentLoginDisplaySettings(): Promise<LoginDisplaySettings> {
  try {
    return await loadLoginDisplaySettings();
  } catch (error) {
    console.error("Could not load sign-in page display settings", error);
    return DEFAULT_LOGIN_DISPLAY_SETTINGS;
  }
}

export async function saveLoginDisplaySettings(settings: LoginDisplaySettings, updatedBy: string): Promise<void> {
  await writeAppSetting(KEY, settings, updatedBy);
}
