export type Item = {
  id:string
  type:'document'|'note'|'task'|'table'|'record'
  title:string
  body:string
  refs:string[]
  fields:Record<string,string|number|boolean>
  rows?:Record<string,string|number|boolean|null>[]
  status?:'todo'|'running'|'blocked'|'done'
  cursor?:number
  steps?:{name:string,args:Record<string,unknown>}[]
  results?:{name:string,error?:string,value?:unknown}[]
  createdAt:string
  updatedAt:string
}
export type Command={name:string;description:string;mutates:boolean;schema:{properties:Record<string,any>;required:string[]}}
export type Run=(name:string,args?:Record<string,unknown>)=>Promise<any>
