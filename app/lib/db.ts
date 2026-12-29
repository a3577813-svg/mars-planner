import {Pool,type PoolClient} from "pg";
import {AsyncLocalStorage} from "node:async_hooks";

const globalForDb=globalThis as unknown as {marsDb?:Pool};
export const pool=globalForDb.marsDb??new Pool({connectionString:process.env.DATABASE_URL});
if(process.env.NODE_ENV!=="production")globalForDb.marsDb=pool;

export type PeriodTransaction={client:PoolClient;periodId:string;afterCommit:Array<()=>void>;closed:boolean};
export const periodTransactions=new AsyncLocalStorage<PeriodTransaction>();

// The original APIs keep their query interface but all period queries within
// a request use ONE transaction/connection. Never reuse a released client.
export const db={
  query: ((...args:any[])=>{
    const context=periodTransactions.getStore();
    if(context?.closed)throw new Error("Period transaction already closed");
    const connection=context?.client??pool;
    return (connection.query as any).apply(connection,args);
  }) as typeof pool.query
};
