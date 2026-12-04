const {options,withDemo} = require("./session.cjs");

withDemo(options(),async page=>{
  const capabilities = await page.evaluate(()=>Object.fromEntries(
    [...GemapiEditing.capabilities].map(([family, modes])=>[family,[modes.creation,modes.edition]])));
  console.log(JSON.stringify(capabilities,null,2));
}).catch(error=>{ console.error(error.message); process.exitCode=1; });
