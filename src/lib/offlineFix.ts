/**
 * A fix bundle made from a failure export CloudBeat wrote to a folder ("tests fix --from"), for a machine that cannot
 * reach CloudBeat: no links, no follow-up commands against the API, and the code that ran.
 */
export interface IOfflineInfo {
    // file name of the export
    export: string;
    resultId?: number | null;
    runDate?: string | null;
    environment?: string | null;
    // the test has a Test Health status (without one, the item only carries the name)
    hasHealth: boolean;
    failureReason?: string | null;
    sameErrorAsPreviousRun?: boolean | null;
    code?: { syncType?: string | null; uploadedFileName?: string | null; syncedAt?: string | null; gitBranch?: string | null; revision?: string | null } | null;
    // the local code differs from what ran (best effort)
    codeWarning?: string | null;
    // the local code is what ran (checked against the export's file list)
    codeMatch?: string | null;
    // files CloudBeat left out of the export, with the reason
    leftOut?: string[];
}
