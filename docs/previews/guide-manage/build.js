// node build.js：手机的样式和 logo 取自 guide-home 样稿，拼成一个能直接打开的 index.html。
const fs=require("fs"),path=require("path");
const home=fs.readFileSync(process.argv[2],"utf8");
const css=home.slice(home.indexOf("<style>")+7,home.indexOf("body{margin:0;background:#eef1f5"));
const r=f=>fs.readFileSync(path.join(__dirname,f),"utf8").replace(/\r\n/g,"\n");
fs.writeFileSync(path.join(__dirname,"index.html"),r("page.html").replace("/*FLD*/",()=>css).replace("/*JS*/",()=>r("page.js")));
