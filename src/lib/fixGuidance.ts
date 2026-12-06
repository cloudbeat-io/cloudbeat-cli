/* Pieces of the fix bundle's Markdown: what PROMPT.md tells the agent about a status, table cells, code fences. */

export const STATUS_GUIDANCE: { [status: string]: string } = {
    broken: 'It fails consistently, so the test most likely no longer matches the application (changed locator, text, flow or test data).',
    flaky: 'It fails intermittently, so look for timing problems: missing waits for an element or network call, an explicit timeout shorter than a delay that varies from run to run, order dependent tests, shared test data, animations. Waits check at intervals, not continuously (in Playwright the gaps grow to several hundred milliseconds), so an element that appears shortly before the timeout can still fail the wait - and a screenshot taken after the failure then shows it. A fix must make it pass reliably, not just once.',
    regressed: 'It passed before and now fails with the same product defect run after run, so the application most likely changed or broke, not the test. Do not change what the test checks to make it pass. Confirm from the evidence whether the application really misbehaves; if it does, there is nothing to fix in the test: explain the evidence so it can be reported as a bug. Only if the evidence shows the expected behaviour changed on purpose, update the test to the new behaviour.',
    environment: 'CloudBeat attributes it to the environment (unreachable host, DNS, certificate, infrastructure). Check first whether the test code is involved at all - e.g. a hard-coded URL or host that changed. If it is purely infrastructure, there may be nothing to fix in the code: say so.',
};

export const mdCell = (s: any) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').substring(0, 160);

export const fence = (text: string) => {
    const ticks = text.includes('```') ? '````' : '```';
    return `${ticks}\n${text}\n${ticks}`;
};
