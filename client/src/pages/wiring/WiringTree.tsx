import { Button,Space,Tree } from 'antd';
import { useInfiniteQuery } from '@tanstack/react-query';
import { projectKey } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { wiringApi as api } from './api';
export function WiringTree({project,selected,select}:{project:number;selected:string;select:(tab:string,parent?:string)=>void}){
 const cables=useInfiniteQuery({queryKey:[...projectKey(project),'wiring','tree','cable'],initialPageParam:0,queryFn:({pageParam,signal})=>api.list(project,'cable',{q:'',limit:100,offset:pageParam},signal),getNextPageParam:last=>last.offset+last.items.length<last.total?last.offset+last.items.length:undefined});
 const strips=useInfiniteQuery({queryKey:[...projectKey(project),'wiring','tree','strip'],initialPageParam:0,queryFn:({pageParam,signal})=>api.list(project,'strip',{q:'',limit:100,offset:pageParam},signal),getNextPageParam:last=>last.offset+last.items.length<last.total?last.offset+last.items.length:undefined});
 return <div className="wire-stack wire-tree"><Tree blockNode defaultExpandedKeys={['cables','strips']} selectedKeys={[selected]} treeData={[
  {key:'cables',title:'Кабели',children:cables.data?.pages.flatMap(page=>page.items.map(item=>({key:'cable:'+item.id,title:<span className="wire-tree-label" title={item.label}>{item.label}</span>})))},
  {key:'strips',title:'Клеммники',children:strips.data?.pages.flatMap(page=>page.items.map(item=>({key:'strip:'+item.id,title:<span className="wire-tree-label" title={item.label}>{item.label}</span>})))},
  {key:'points',title:'Все точки подключения'},{key:'connections',title:'Соединения'},{key:'circuits',title:'Цепи'},{key:'issues',title:'Проблемы'},{key:'history',title:'История'},
 ]} onSelect={keys=>{const key=String(keys[0]??''),[kind,id]=key.split(':');if(id)select(kind==='cable'?'cores':'points',id);else if(key)select(key);}} />
 {cables.isError&&<QueryError error={cables.error} retry={cables.refetch}/>} {strips.isError&&<QueryError error={strips.error} retry={strips.refetch}/>}
 <Space wrap>{cables.hasNextPage&&<Button loading={cables.isFetchingNextPage} onClick={()=>{void cables.fetchNextPage();}}>Ещё кабели дерева</Button>}{strips.hasNextPage&&<Button loading={strips.isFetchingNextPage} onClick={()=>{void strips.fetchNextPage();}}>Ещё клеммники дерева</Button>}</Space>
 </div>;
}
