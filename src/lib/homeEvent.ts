/**
 * Kind-1 post announcing the 2140.wtf third-anniversary party in London.
 * Linked directly so visitors can open the announcement in-app.
 */
export const HOME_EVENT_POST_PATH =
  '/nevent1qgs0hgdmmz440ujcvuc40hhatt7femdqqnrgghuemvcknljtvxa8g9sqyrhe73vwwmuwka9g4tvy7akpse6ph5s6vrerjjylhd32q22a2dkwus03j4v';

/** Event runs 18:00–23:00 on Saturday 2 January 2027 (London, GMT). */
const HOME_EVENT_ENDS_AT = Date.parse('2027-01-03T00:00:00Z');

/** Whether the London anniversary notice should still be shown. */
export function isHomeEventActive(now = Date.now()): boolean {
  return now < HOME_EVENT_ENDS_AT;
}
