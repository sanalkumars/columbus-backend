import 'dotenv/config';
import { DataSource } from 'typeorm';

const dir = import.meta.dirname.replaceAll('\\', '/');

export const dataSourceOptions = {
  type: 'postgres' as const,
  url: process.env.DATABASE_URL,
  entities: [`${dir}/../**/*.entity{.ts,.js}`],
  migrations: [`${dir}/migrations/*{.ts,.js}`],
  synchronize: false, // schema changes only through migrations
};

export default new DataSource(dataSourceOptions);