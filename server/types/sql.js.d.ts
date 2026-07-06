declare module 'sql.js' {
  interface Database {
    run(sql: string, params?: any[]): void;
    prepare(sql: string): Statement;
    exec(sql: string): void;
    export(): Uint8Array;
    close(): void;
  }

  interface Statement {
    bind(params: any[]): void;
    step(): boolean;
    getAsObject(): any;
    free(): void;
  }

  interface SQLStatic {
    Database: new (data?: ArrayLike<number>) => Database;
  }

  const initSqlJs: (config?: { locateFile?: (file: string) => string }) => Promise<SQLStatic>;
  export default initSqlJs;
}
