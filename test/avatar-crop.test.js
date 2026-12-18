import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');
const handler = html.slice(html.indexOf('let pendingProfilePhoto'),html.indexOf('function removeProfilePhoto'));

for (const [width,height,x,y] of [[800,500,150,0],[500,800,0,150],[500,500,0,0]]) {
  test(`avatar ${width}x${height} crops to center and fills the saved canvas`,()=>{
    let crop;
    const canvas = {
      getContext:()=>({drawImage(_img,...args){crop=args;}}),
      toDataURL:()=> 'cropped'
    };
    const ctx = vm.createContext({
      FileReader:class { readAsDataURL(){ this.onload(); } },
      Image:class { set src(value){this.width=width;this.height=height;this.onload();} },
      document:{createElement:()=>canvas},fileExtension:()=> 'jpg',
      updateProfilePreview(){},notify(){},_profilePhotoData:null
    });
    vm.runInContext(handler,ctx);
    ctx.handleProfilePhoto({target:{files:[{name:'avatar.jpg',type:'image/jpeg',size:1024}]}});
    assert.deepEqual(crop,[x,y,500,500,0,0,canvas.width,canvas.height]);
    assert.equal(canvas.width,canvas.height);
    assert.equal(ctx._profilePhotoData,'cropped');
    assert.doesNotMatch(html,/handleProfilePhoto\s*=|interceptProfileImageUploads/);
  });
}
