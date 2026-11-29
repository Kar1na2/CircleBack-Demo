import "server-only";
import { getCompareForPage, getMeetingList, getProposalsForPage, getViewForPage } from "@/lib/server/api-data";
import type { DataSource } from "./source";

/**
 * The full app: Postgres, through exactly the functions the API routes and pages used before the seam existed.
 * Views, compares and proposals go through the "use cache" page reads (instant navigation); the meeting list is
 * read per request.
 */
export const prismaSource: DataSource = {
  mode: "app",
  listMeetings: getMeetingList,
  getView: getViewForPage,
  getCompare: getCompareForPage,
  getProposals: getProposalsForPage,
};
