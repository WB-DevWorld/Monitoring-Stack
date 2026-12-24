// Umami creates its first user as admin with the password "umami", which everybody knows. This runs before the
// server listens and replaces that password with UMAMI_ADMIN_PASSWORD, but only while the user still has the
// original one: a password changed later in Umami is never touched. PostgreSQL's pgcrypto does the hashing; it knows
// bcrypt hashes as $2a$ only, and Umami writes the same thing as $2b$, so the comparison starts after that prefix.
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

try {
  await prisma.$executeRaw`create extension if not exists pgcrypto`;
  const changed = await prisma.$executeRaw`
    update "user"
       set password = crypt(${process.env.UMAMI_ADMIN_PASSWORD}, gen_salt('bf', 10))
     where substr(password, 4) = substr(crypt('umami', '$2a' || substr(password, 4)), 4)`;
  console.log(
    changed > 0
      ? 'The first admin password now comes from UMAMI_ADMIN_PASSWORD.'
      : 'No user has the original password; nothing changed.',
  );
} catch {
  // Without the error itself: it could repeat the values handed to the database.
  console.error('Could not check the first admin password, so Umami does not start.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
