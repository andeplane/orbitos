import {icon} from '../web/icons.mjs'
export function Icon({name,size=18}:{name:string,size?:number}){
  return <span aria-hidden="true" className="symbol" dangerouslySetInnerHTML={{__html:icon(name,size)}}/>
}
