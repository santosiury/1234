import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../src/persistence/prisma.service";
import { PrismaMarketplaceRepository } from "../src/marketplace/prisma-marketplace.repository";
import { fixture } from "./support/phase25.fixture";
import { areaSchema, updateAreaSchema } from "../src/marketplace/validation";
test("municipality selection proofs validate code/city/UF, canonicalize spelling and are never persisted", () => {
  assert.deepEqual(
    areaSchema.parse({
      municipalityCode: "4201406",
      city: "ararangua",
      state: "sc",
    }),
    { city: "Araranguá", state: "SC" },
  );
  for (const body of [
    { municipalityCode: "4201406", city: "Araranguá", state: "RS" },
    { municipalityCode: "4201406", city: "Criciúma", state: "SC" },
    { municipalityCode: "9999999", city: "Araranguá", state: "SC" },
  ])
    assert.equal(areaSchema.safeParse(body).success, false);
  assert.equal(
    updateAreaSchema.safeParse({ municipalityCode: "4201406" }).success,
    false,
  );
  assert.deepEqual(updateAreaSchema.parse({ isActive: false }), {
    isActive: false,
  });
  assert.deepEqual(areaSchema.parse({ city: "Cidade legada", state: "SC" }), {
    city: "Cidade legada",
    state: "SC",
  });
});
test("authenticated batch creates individual services in several categories and repeating never overwrites or reactivates", async () => {
  const f = await fixture();
  try {
    const input = {
      services: [
        {
          categoryId: f.catalog.categoryRows[0].id,
          title: "Eletricista residencial",
          description: "Descrição personalizada.",
        },
        {
          categoryId: f.catalog.categoryRows[0].id,
          title: "Eletricista predial",
          description: null,
        },
        {
          categoryId: f.catalog.categoryRows[1].id,
          title: "Reparo de vazamentos",
          description: "Reparo em tubulações acessíveis.",
        },
      ],
    };
    assert.equal(
      (await f.call("provider/me/services/batch", "POST", input)).status,
      401,
    );
    assert.equal(
      (await f.call("provider/me/services/batch", "POST", input, f.client))
        .status,
      403,
    );
    const response = await f.call(
      "provider/me/services/batch",
      "POST",
      input,
      f.provider,
    );
    assert.equal(response.status, 201);
    const first = await response.json();
    assert.equal(first.created, 3);
    assert.equal(first.items.length, 3);
    await f.catalog.updateService(f.provider.user.id, first.items[0].id, {
      isActive: false,
    });
    const replay = await (
      await f.call(
        "provider/me/services/batch",
        "POST",
        {
          services: input.services.map((s) => ({
            ...s,
            description: "Não sobrescrever.",
          })),
        },
        f.provider,
      )
    ).json();
    assert.equal(replay.created, 0);
    assert.equal(replay.existing, 3);
    assert.equal(replay.items[0].description, "Descrição personalizada.");
    assert.equal(replay.items[0].isActive, false);
    assert.deepEqual(
      replay.items.map((s: { id: string }) => s.id),
      first.items.map((s: { id: string }) => s.id),
    );
    assert.equal((await f.catalog.own(f.provider.user.id)).services.length, 4);
    for (const invalid of [
      { services: [] },
      { services: [input.services[0], input.services[0]] },
      { services: [{ ...input.services[0], providerId: f.workspace.id }] },
      { ...input, userId: f.other.user.id },
    ])
      assert.equal(
        (
          await f.call(
            "provider/me/services/batch",
            "POST",
            invalid,
            f.provider,
          )
        ).status,
        400,
      );
    const count = (await f.catalog.own(f.provider.user.id)).services.length;
    assert.equal(
      (
        await f.call(
          "provider/me/services/batch",
          "POST",
          {
            services: [
              input.services[0],
              { categoryId: randomUUID(), title: "Categoria inválida" },
            ],
          },
          f.provider,
        )
      ).status,
      400,
    );
    assert.equal(
      (await f.catalog.own(f.provider.user.id)).services.length,
      count,
    );
  } finally {
    await f.app.close();
  }
});
for (const fail of [false, true])
  test(`concrete batch repository is Serializable, owner-scoped and rolls back all records when write fails=${fail}`, async () => {
    const uid = randomUUID(),
      providerId = randomUUID(),
      categoryId = randomUUID();
    let saved: { id: string; title: string }[] = [],
      inserts = 0;
    const tx = {
      providerProfile: {
        findFirst: async (args: Prisma.ProviderProfileFindFirstArgs) => {
          assert.deepEqual(args.where, {
            userId: uid,
            isActive: true,
            user: { isActive: true },
          });
          return { id: providerId };
        },
      },
      serviceCategory: { findMany: async () => [{ id: categoryId }] },
      providerService: {
        findMany: async (args: Prisma.ProviderServiceFindManyArgs) => {
          assert.deepEqual(args.where, { providerId });
          return saved;
        },
        create: async ({
          data,
        }: {
          data: { title: string; providerId: string };
        }) => {
          assert.equal(data.providerId, providerId);
          if (++inserts === 2 && fail) throw Error("private SQL detail");
          const row = { id: randomUUID(), title: data.title };
          saved.push(row);
          return row;
        },
      },
    };
    const client = {
      $transaction: async (
        run: (v: typeof tx) => Promise<unknown>,
        options: { isolationLevel: string },
      ) => {
        assert.equal(options.isolationLevel, "Serializable");
        const before = [...saved];
        try {
          return await run(tx);
        } catch (e) {
          saved = before;
          throw e;
        }
      },
    };
    const prisma = new PrismaService(
      new ConfigService({ PERSISTENCE_ENABLED: false }),
      () => {
        throw Error("No database allowed");
      },
    );
    prisma.orm = () => client as unknown as PrismaClient;
    const repo = new PrismaMarketplaceRepository(prisma);
    const operation = repo.createServicesBatch(uid, {
      services: [
        { categoryId, title: "Residencial" },
        { categoryId, title: "Predial" },
      ],
    });
    if (fail) {
      await assert.rejects(operation);
      assert.deepEqual(saved, []);
    } else {
      const result = await operation;
      assert.equal(result.created, 2);
      assert.equal(saved.length, 2);
    }
  });
