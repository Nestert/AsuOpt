import type { SignalCounts } from '../contracts/devices';
export const ioTypes=['AI','AO','DI','DO'] as const;
export const emptyIoCounts=():SignalCounts=>({AI:0,AO:0,DI:0,DO:0});
/** Maximum flow over at most fifteen shared-mode groups. A universal channel
 * contributes one physical unit, even when it has several compatible modes. */
export function matchIoReserve(required:SignalCounts,groups:Array<{mask:number;count:number}>){
  const sink=20,size=21,capacity=Array.from({length:size},()=>Array<number>(size).fill(0)),original=ioTypes.map(type=>required[type]),demand=original.reduce((sum,count)=>sum+count,0);
  for(const [index,count]of original.entries())capacity[0][index+1]=count;
  for(const {mask,count}of groups){if(!Number.isInteger(mask)||mask<1||mask>15||!Number.isSafeInteger(count)||count<0)throw new Error('Invalid channel capacity');const node=mask+4;capacity[node][sink]+=count;for(let index=0;index<4;index++)if(mask&(1<<index))capacity[index+1][node]=demand;}
  let flow=0;
  while(true){const parent=Array<number>(size).fill(-1),queue=[0];parent[0]=0;for(let cursor=0;cursor<queue.length&&parent[sink]<0;cursor++)for(let next=0;next<size;next++)if(parent[next]<0&&capacity[queue[cursor]][next]>0){parent[next]=queue[cursor];queue.push(next);}if(parent[sink]<0)break;let amount=Infinity;for(let node=sink;node!==0;node=parent[node])amount=Math.min(amount,capacity[parent[node]][node]);for(let node=sink;node!==0;node=parent[node]){capacity[parent[node]][node]-=amount;capacity[node][parent[node]]+=amount;}flow+=amount;}
  return{canMeetAll:flow===demand,assignedReserve:Object.fromEntries(ioTypes.map((type,index)=>[type,required[type]-capacity[0][index+1]])) as SignalCounts};
}
