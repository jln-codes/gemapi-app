async function openRelationPicker(select) {
  const picker = select.locator('xpath=ancestor::details[@data-relation-picker][1]');
  if (await picker.getAttribute('open') === null) await picker.locator(':scope > summary').click();
  return picker;
}
module.exports = {openRelationPicker};
