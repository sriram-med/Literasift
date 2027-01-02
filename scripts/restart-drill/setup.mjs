import { FileBucket } from "../../server/storage.mjs";
import { setPassword } from "../../server/accounts.mjs";
const dir = process.env.DATA_DIR, N = Number(process.env.FAKE_MOLS || 20);
await setPassword("boss@example.org")("a-long-test-password-1");
const b = new FileBucket(dir + "/objects");
await b.put("bench.json", JSON.stringify({ profiles:[{ email:"boss@example.org", name:"Boss", role:"manager", active:true }], clients:[{ id:"k1", name:"Acme", dateBasis:"pdat" }],
  watches:Array.from({ length:N }, (_, m) => ({ portfolio:"Acme", client:"k1", molecule:"drugname" + String(m).padStart(2, "0"), query:'"drugname' + String(m).padStart(2, "0") + '"[tiab]', auto:false })),
  settings:{ countDefault:"publication", pullWeek:"off", autoPull:false, flags:{ swift_engine:true } }, runs:[], articles:{}, assignments:[] }));
console.log("ready");
