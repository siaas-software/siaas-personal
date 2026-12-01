import assert from "node:assert/strict";

export async function assertApprovalVisibility(page, card) {
  await card.scrollIntoViewIfNeeded();
  const failures = await card.evaluate(section => {
    const failures = [];
    const composer = section.closest('.composer-approvals').nextElementSibling;
    const composerRect = composer.getBoundingClientRect();
    const targets = [section.querySelector('strong'), section.querySelector('[role=timer]'), section.querySelector('summary'), ...section.querySelectorAll('button')];
    for (const element of targets) {
      const name = element.textContent.trim();
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0 || box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) failures.push(`${name}: outside viewport`);
      if (element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1) failures.push(`${name}: content clipped`);
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        const bounds = ancestor.getBoundingClientRect();
        if (/hidden|clip|auto|scroll/.test(style.overflowX) && (box.left < bounds.left - 1 || box.right > bounds.right + 1)) failures.push(`${name}: horizontal ancestor clipping`);
        if (/hidden|clip|auto|scroll/.test(style.overflowY) && (box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1)) failures.push(`${name}: vertical ancestor clipping`);
      }
      if (box.left < composerRect.right && box.right > composerRect.left && box.top < composerRect.bottom && box.bottom > composerRect.top) failures.push(`${name}: composer overlap`);
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!hit || !(element.contains(hit) || hit.contains(element))) failures.push(`${name}: obscured`);
    }
    return failures;
  });
  assert.deepEqual(failures, []);
  assert.equal(await card.getByRole('button').count(), 3);
  for (const button of await card.getByRole('button').all()) {
    await button.focus();
    assert(await button.evaluate(element => document.activeElement === element), 'Approval control must accept keyboard focus');
  }
}

export async function checkApprovalLayouts(page, card) {
  try {
    for (const viewport of [{width:1280,height:1050},{width:1024,height:768},{width:390,height:844}]) {
      await page.setViewportSize(viewport);
      for (const zoom of [1, 1.25, 1.5, 2]) {
        await page.evaluate(value => { document.documentElement.style.zoom = String(value); }, zoom);
        await assertApprovalVisibility(page, card);
      }
    }
  } finally {
    await page.evaluate(() => { document.documentElement.style.zoom = ''; });
    await page.setViewportSize({width:1280,height:1050});
  }
}
