import type { InspectionAction, InspectionDetail } from "@tournament-admin/shared";
import { readJson, sendAuthorized } from "../deviceApi";
import { paths } from "../display/api";

export interface InspectionSaveBody {
  action: InspectionAction;
  checked_keys: string[];
  notes: string;
}

/** Saves a team's inspection with the device's own token. A refused save
 * throws ApiStatusError; one that never reached the server throws Unreachable. */
export async function saveInspection(
  getToken: () => string,
  sessionId: number,
  teamId: number,
  body: InspectionSaveBody
): Promise<InspectionDetail> {
  return readJson<InspectionDetail>(await sendAuthorized("PUT", paths.inspection(sessionId, teamId), getToken(), body));
}
