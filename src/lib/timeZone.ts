/** "UTC", "UTC+1", "UTC-3:30": this machine's offset from UTC at the given time. */
export const utcOffsetLabel = (at = new Date()) => {
    const minutes = -at.getTimezoneOffset();
    if (!minutes) {
        return 'UTC';
    }
    const abs = Math.abs(minutes);
    return `UTC${minutes > 0 ? '+' : '-'}${Math.floor(abs / 60)}${abs % 60 ? `:${String(abs % 60).padStart(2, '0')}` : ''}`;
};

// the Markdown files show local times, while CloudBeat's JSON and export file names use UTC: say which is which
export const timeZoneNote = (now = new Date()) =>
    `Times are this machine's local time (${utcOffsetLabel(now)}); times in JSON files and export file names are UTC.`;
