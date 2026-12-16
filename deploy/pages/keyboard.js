// US physical keys for the demo's standard Xfce keyboard layout. The UI
// must obtain a positive focus confirmation before invoking this function.
const keys = new Map()
const pair = (code, a, b) => {
  keys.set(a,[code,false])
  if(b) keys.set(b,[code,true])
}
for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') pair('Key'+c,c.toLowerCase(),c)
Array.from('1234567890').forEach((c,i)=>pair('Digit'+c,c,'!@#$%^&*()'[i]))
for (const [i,name] of ['Minus','Equal','BracketLeft','BracketRight','Backslash','Semicolon','Quote','Comma','Period','Slash','Backquote'].entries())
  pair(name,"-=[]\\;',./\x60"[i],"_+{}|:\"<>?~"[i])
pair('Space',' ')
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms))
export async function typeLine(canvas,text) {
  if (!text || text.length>512) throw Error('Review a line of up to 512 characters.')
  const codes=Array.from(text,c=>keys.get(c))
  if (codes.some(c=>!c)) throw Error('The demo keyboard uses US English. Replace special characters before typing.')
  const key=(code,down)=>canvas.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code,bubbles:true,cancelable:true}))
  for (const [code,shift] of codes) {
    if(document.hidden || document.activeElement!==canvas) throw Error('Typing stopped because the VM lost focus. Check the text already entered.')
    if(shift) key('ShiftLeft',true)
    key(code,true)
    await delay(19)
    key(code,false)
    if(shift) key('ShiftLeft',false)
    await delay(15)
  }
}
