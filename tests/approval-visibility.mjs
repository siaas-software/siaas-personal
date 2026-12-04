import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

export async function assertApprovalVisibility(page, card) {
  await card.scrollIntoViewIfNeeded();
  const geometry = await card.evaluate(section => {
    const failures = [];
    const rect = element => element.getBoundingClientRect().toJSON();
    const identify = element => element.tagName.toLowerCase() + (element.className ? '.' + String(element.className).trim().split(/\s+/).join('.') : '');
    const composer = section.closest('.composer-approvals').nextElementSibling;
    const composerRect = rect(composer);
    const targets = [section.querySelector('strong'), section.querySelector('[role=timer]'), section.querySelector('summary'), ...section.querySelectorAll('button')];
    const elements = targets.map((element, index) => {
      if (!element) { failures.push(`target ${index}: missing`); return {index}; }
      const name = `${index}:${element.tagName.toLowerCase()}`;
      const box = rect(element);
      if (box.width <= 0 || box.height <= 0 || box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) failures.push(`${name}: outside viewport`);
      if (element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1) failures.push(`${name}: content clipped`);
      const ancestors = [];
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        const bounds = rect(ancestor);
        const clippedX = /hidden|clip|auto|scroll/.test(style.overflowX) && (box.left < bounds.left - 1 || box.right > bounds.right + 1);
        const clippedY = /hidden|clip|auto|scroll/.test(style.overflowY) && (box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1);
        ancestors.push({element:identify(ancestor), bounds, overflowX:style.overflowX, overflowY:style.overflowY, clippedX, clippedY});
        if (clippedX || clippedY) failures.push(`${name}: ${clippedX ? 'horizontal' : ''} ${clippedY ? 'vertical' : ''} ancestor clipping at ${identify(ancestor)}`);
      }
      if (box.left < composerRect.right && box.right > composerRect.left && box.top < composerRect.bottom && box.bottom > composerRect.top) failures.push(`${name}: composer overlap`);
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!hit || !(element.contains(hit) || hit.contains(element))) failures.push(`${name}: obscured`);
      return {name, box, clientWidth:element.clientWidth, scrollWidth:element.scrollWidth, ancestors};
    });
    return {failures, viewport:{width:innerWidth,height:innerHeight}, devicePixelRatio, zoom:getComputedStyle(document.documentElement).zoom, section:rect(section), composer:composerRect, elements};
  });
  try {
    assert.deepEqual(geometry.failures, [], JSON.stringify(geometry));
    assert.equal(await card.getByRole('button').count(), 3);
    for (const button of await card.getByRole('button').all()) {
      await button.focus();
      assert(await button.evaluate(element => document.activeElement === element), 'Approval control must accept keyboard focus');
    }
  } catch (error) { error.geometry = geometry; throw error; }
}

export async function checkApprovalLayouts(page, card, scenario = {}) {
  let current;
  let primary;
  const originalViewport = page.viewportSize();
  const originalZoom = await page.evaluate(() => document.documentElement.style.zoom);
  try {
    for (const viewport of [{width:1280,height:1050},{width:1024,height:768},{width:390,height:844}]) {
      await page.setViewportSize(viewport);
      for (const zoom of [1, 1.25, 1.5, 2]) {
        current = {...scenario, viewport, zoom};
        await page.evaluate(value => { document.documentElement.style.zoom = String(value); }, zoom);
        await assertApprovalVisibility(page, card);
      }
    }
  } catch (error) {
    primary = error;
    console.error('APPROVAL LAYOUT FAILURE', JSON.stringify(current), error);
    // Capture the failing viewport BEFORE any restoration or server shutdown.
    try {
      await mkdir('test-results/rc7-ui', {recursive:true});
      await writeFile('test-results/rc7-ui/approval-layout-failure.json', JSON.stringify({...current, geometry:error.geometry, error:error.stack || String(error)}, null, 2));
      await page.screenshot({path:'test-results/rc7-ui/approval-layout-failure.png', fullPage:false});
    } catch (captureError) { console.error('Secondary layout evidence failure:', captureError); }
    throw error;
  } finally {
    try {
      await page.evaluate(value => { document.documentElement.style.zoom = value; }, originalZoom);
      if (originalViewport) await page.setViewportSize(originalViewport);
    } catch (restoreError) {
      if (primary) console.error('Secondary layout restoration failure:', restoreError);
      else throw restoreError;
    }
  }
}
