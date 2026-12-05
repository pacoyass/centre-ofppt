import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import pg from 'pg';
import { config } from './index.js';

const prismaClientSingleton = () => {
  const pool = new pg.Pool({ connectionString: config.db.url });
  const adapter = new PrismaPg(pool);
  return new PrismaClient({ adapter });
};

const prisma = globalThis.prisma ?? prismaClientSingleton();

export default prisma;

// Handle BigInt serialization
BigInt.prototype.toJSON = function () {
  const int = Number.parseInt(this.toString(), 10);
  return int ?? this.toString();
};

if (process.env.NODE_ENV !== 'production') globalThis.prisma = prisma;
