import {Pool,type PoolClient} from "pg";
import {AsyncLocalStorage} from "node:async_hooks";

const globalForDb=globalThis as unknown as {marsDb?:Pool};
export const pool=globalForDb.marsDb??new Pool({connectionString:process.env.DATABASE_URL});
if(process.env.NODE_ENV!=="production")globalForDb.marsDb=pool;

export type PeriodTransaction={client:PoolClient;periodId:string;afterCommit:Array<()=>void>;closed:boolean;queryTail?:Promise<unknown>};
export const periodTransactions=new AsyncLocalStorage<PeriodTransaction>();

// The original APIs keep their query interface but all period queries within
// a request use ONE transaction/connection. Never reuse a released client.
export const db={
  query: ((...args:any[])=>{
    const context=periodTransactions.getStore();
    if(context?.closed)throw new Error("Period transaction already closed");
    if(!context)return (pool.query as any).apply(pool,args);
    // pg 8 warns about concurrent query() on one client. Request handlers
    // may use Promise.all, but their transaction queries must be serialized.
    const result=(context.queryTail??Promise.resolve()).then(
      ()=> (context.client.query as any).apply(context.client,args)
    );
    context.queryTail=result.catch(()=>{});
    return result;
  }) as typeof pool.query
};
