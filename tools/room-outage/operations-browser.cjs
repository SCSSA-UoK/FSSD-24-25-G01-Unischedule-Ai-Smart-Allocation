const assert = require('node:assert/strict');

async function checkOperations({ chromium, expect }, url, snapshot) {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(8000);
    const button = name => page.getByRole('button', { name, exact: true }).first();
    const field = name => name === 'Description' ? page.locator('textarea') : page.getByLabel(name, { exact: true });
    async function submit(label, endpoint, status) {
      const response = page.waitForResponse(r => r.url().endsWith(endpoint) && r.request().method() === 'POST');
      await button(label).click();
      assert.equal((await response).status(), status, endpoint);
    }
    await page.goto(new URL('/operations', url).href);
    await field('Demo role').selectOption('admin');
    await submit('Switch Dev JWT', '/auth/dev-token', 200);
    await expect(page.getByText('admin-01 (admin)', { exact: true })).toBeVisible();
    const initial = snapshot();
    const unrelated = await page.request.post(new URL('/outage/operations/disruptions', url).href,
      { data: { scenarioId: 'different-scenario' } });
    assert.equal(unrelated.status(), 422);
    for (const decision of ['Reject Plan', 'Approve Plan']) {
      await button('Incident Board').click();
      await page.getByRole('combobox', { name: 'Type', exact: true }).selectOption('room_maintenance');
      for (const [name, value] of Object.entries({
        'Scenario ID': 'room-outage-2027-01-11-direct', 'Scenario revision': '0',
        'Session ID': 'OUTAGE_TARGET', 'Room ID': 'A7406',
        'Start time (Asia/Colombo)': '2027-01-11T09:00',
        'End time (Asia/Colombo)': '2027-01-11T12:00', Description: 'Emergency maintenance',
      })) await field(name).fill(value);
      await submit('Create Disruption & Recovery Case', '/disruptions', 201);
      const selected = page.locator('.ops-item-selected');
      await expect(selected).toContainText('reported');
      await selected.getByText('Sync Constraints').click();
      await expect(selected).toContainText('(rev 1)');
      const plans = page.waitForResponse(async r => r.url().endsWith('/recommendations') &&
        r.ok() && (await r.json()).plans?.length === 1);
      await selected.getByText('Start AI Investigation').click();
      await plans;
      await button('Refresh').click();
      await expect(selected).toContainText('awaiting_approval');
      await button('Approvals & Apply').click();
      await expect(page.getByText(/Allocation ranked A11201 first/)).toBeVisible();
      await page.getByLabel(/Decision Reason/).fill('Synthetic maintenance recovery review');
      if (decision === 'Reject Plan') {
        await submit(decision, '/decision', 200);
        await expect(page.getByText('rejected', { exact: true })).toBeVisible();
        assert.deepEqual(snapshot(), initial);
        await expect(button('Notifications (0)')).toBeVisible();
      } else {
        await page.screenshot({ path: 'docs/evidence/room-outage-approval.png', fullPage: true });
        await submit(decision, '/decision', 202);
        await submit('Apply Approved Plan to Simulation (Spring Boot)', '/apply', 200);
        await button('Notifications (2)').click();
        await expect(page.getByText(/OUTAGE_TARGET: A7406 -> A11201/)).toHaveCount(2);
        assert.equal(snapshot().applicationCount, 1);
        assert.deepEqual(snapshot().assignments.map(item => item.roomId), ['A11201', 'A7406']);
        await page.screenshot({ path: 'docs/evidence/room-outage-notifications.png', fullPage: true });
        const [copy] = await Promise.all([
          page.waitForEvent('popup'),
          page.getByRole('link', { name: /Check applied simulation copy/ }).click(),
        ]);
        await expect(copy.locator('#outage-copy')).toContainText('Applied changes: 1');
        await expect(copy.locator('#outage-copy')).toContainText('OUTAGE_TARGET · A7 406 → A11 201');
        await expect(copy.locator('#outage-copy')).toContainText('OUTAGE_AFTER · A7 406 → A7 406');
      }
    }
    console.log('PASS React Operations reporting, rejection, approval, copied application and notifications');
  } finally { await browser.close(); }
}

module.exports = { checkOperations };
