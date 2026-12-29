// node pair.js <out/cmp|out/af|...> <名字,名字>：改前 | 改后 拼成一张（电脑上下、手机左右），存到 out/send/
const path=require("path"),fs=require("fs"),s=require(path.resolve(__dirname,"../../node_modules/sharp"));
const dir=path.resolve(__dirname,process.argv[2]),O=__dirname+"/out/send";fs.mkdirSync(O,{recursive:true});
(async()=>{for(const n of process.argv[3].split(",")){const f=k=>[`${dir}/${n}-${k}.png`][0];if(!fs.existsSync(f("old"))||!fs.existsSync(f("new"))){console.log("没有图",n);continue}
const A=await s(f("old")).metadata(),B=await s(f("new")).metadata(),side=A.width<1000,H=side?1500:1100;const g=(k,m)=>s(f(k)).extract({left:0,top:0,width:m.width,height:Math.min(H,m.height)}).png().toBuffer();const ha=Math.min(H,A.height),hb=Math.min(H,B.height);
await s({create:{width:side?A.width+B.width+20:A.width,height:side?Math.max(ha,hb):ha+hb+20,channels:3,background:"#ff00aa"}}).composite([{input:await g("old",A),left:0,top:0},{input:await g("new",B),left:side?A.width+20:0,top:side?0:ha+20}]).png().toFile(`${O}/${n}.png`);console.log("out/send/"+n+".png")}})();
