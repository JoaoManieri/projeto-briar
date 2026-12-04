export function DiffCode({text,conflicted=false}:{text:string;conflicted?:boolean}){
  let zone='';
  return <pre className="diff-code">{text.split('\n').map((line,i)=>{
    let kind='';
    if(conflicted){
      kind=zone;
      if(/^<{7}( |$)/.test(line)){zone='ours';kind='marker ours';}
      else if(/^={7}$/.test(line)&&zone){zone='theirs';kind='marker';}
      else if(/^>{7}( |$)/.test(line)){zone='';kind='marker theirs';}
      else if(/^\|{7}( |$)/.test(line)){zone='base';kind='marker';}
    }else if(/^(diff|index|---|\+\+\+) /.test(line))kind='meta';
    else if(line.startsWith('+'))kind='add';
    else if(line.startsWith('-'))kind='del';
    else if(line.startsWith('@@'))kind='hunk';
    return <span key={i} className={`dl ${kind}`}>{conflicted&&<span className="ln">{i+1}</span>}{line||' '}</span>;
  })}</pre>;
}
