FROM node:16-alpine AS builder
WORKDIR /src
ADD https://github.com/deeleman/react-shopping-cart/archive/8f3f6f96e73cb645f81e6811435f88fb50dfba81.tar.gz /tmp/src.tar.gz
RUN tar -xzf /tmp/src.tar.gz --strip-components=1 && rm /tmp/src.tar.gz
COPY bug.patch /tmp/bug.patch
RUN apk add --no-cache patch \
 && patch -p1 < /tmp/bug.patch \
 && rm /tmp/bug.patch \
 && rm -rf .git

FROM node:14-bullseye-slim AS runtime
WORKDIR /workspace

COPY --from=builder /src /workspace

# Install dependencies using upstream yarn.lock (deasync@0.1.20 bundles linux-x64-node-14)
RUN yarn install --frozen-lockfile --non-interactive

# Create unprivileged tester account (uid 1001) to own locked tests
RUN useradd -m -u 1001 -s /bin/sh tester \
 && mkdir -p /opt/tests \
 && cp /workspace/babel.config.js /opt/tests/babel.config.js \
 && ln -s /workspace/node_modules /opt/tests/node_modules \
 && ln -s /workspace/public /opt/tests/public

# Move co-located test files to /opt/tests/ mirroring directory structure,
# and symlink non-test source files so relative imports resolve to live /workspace/src.
RUN node -e ' \
  const fs = require("fs"); \
  const path = require("path"); \
  const srcRoot = "/workspace/src/app"; \
  const dstRoot = "/opt/tests/src/app"; \
  const isTest = (p) => /\.(spec|test)\.[jt]sx?$/.test(p); \
  const walk = (dir) => { \
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) { \
      const full = path.join(dir, ent.name); \
      const rel = path.relative(srcRoot, full); \
      const dst = path.join(dstRoot, rel); \
      if (ent.isDirectory()) { \
        fs.mkdirSync(dst, { recursive: true }); \
        walk(full); \
      } else if (isTest(ent.name)) { \
        fs.mkdirSync(path.dirname(dst), { recursive: true }); \
        fs.renameSync(full, dst); \
      } else { \
        fs.mkdirSync(path.dirname(dst), { recursive: true }); \
        fs.symlinkSync(full, dst); \
      } \
    } \
  }; \
  walk(srcRoot); \
  fs.mkdirSync("/opt/tests/src", { recursive: true }); \
  fs.symlinkSync("/workspace/src/img", "/opt/tests/src/img"); \
  const rmEmpty = (dir) => { \
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) { \
      if (!ent.isDirectory()) continue; \
      const full = path.join(dir, ent.name); \
      rmEmpty(full); \
      if (fs.readdirSync(full).length === 0) fs.rmdirSync(full); \
    } \
  }; \
  rmEmpty(srcRoot); \
'

# Configure Jest to run locked /opt/tests against live /workspace/src
RUN printf '%s\n' \
  "module.exports = {" \
  "  testEnvironment: 'jest-environment-jsdom'," \
  "  collectCoverage: false," \
  "  rootDir: '/opt/tests'," \
  "  roots: ['/opt/tests']," \
  "  modulePaths: ['/workspace/node_modules']," \
  "  moduleFileExtensions: ['js', 'jsx', 'ts', 'tsx']," \
  "  moduleNameMapper: {" \
  "    '^shopping-cart-api/fixtures/(.*)$': '/workspace/public/api/fixtures/\$1.json'," \
  "    '^shopping-cart/(.*)$': '/opt/tests/src/app/\$1'," \
  "    '\\\\.(css|less|sass|scss)$': 'identity-obj-proxy'" \
  "  }," \
  "  testMatch: ['**/__tests__/**/*.[jt]s?(x)', '**/?(*.)+(spec|test).[tj]s?(x)']," \
  "  testPathIgnorePatterns: ['/node_modules/', '/types/', '/api/']," \
  "  transformIgnorePatterns: ['/node_modules/']," \
  "};" \
  > /opt/tests/jest.config.js

# Regression tests ensuring empty-cart subtotal, 2x1 math, and discount totals are always checked
RUN mkdir -p /opt/tests/src/app/store/__tests__ && printf '%s\n' \
  "import { selectCartSubtotal, selectCartTotal } from '../cartSlice';" \
  "import { getDiscounts } from '../../services/discounts-service';" \
  "import { DiscountType } from '../../types';" \
  "describe('PlacementOps cart regression checks', () => {" \
  "  const items = [" \
  "    { id: 'CAP', code: 'CAP', name: 'Cap', price: 5, image: '' }," \
  "    { id: 'MUG', code: 'MUG', name: 'Mug', price: 12, image: '' }," \
  "    { id: 'SHIRT', code: 'SHIRT', name: 'Shirt', price: 20, image: '' }," \
  "  ];" \
  "  it('returns 0 subtotal when cart is empty even if catalogue has items', () => {" \
  "    const state: any = { items, discountRules: [], cartItems: [], discountItems: [], isLoading: false };" \
  "    expect(selectCartSubtotal(state)).toBe(0);" \
  "    expect(selectCartTotal(state)).toBe(0);" \
  "  });" \
  "  it('multiplies quantity by price in subtotal', () => {" \
  "    const state: any = { items, discountRules: [], cartItems: [{ id: 'CAP', quantity: 2 }], discountItems: [], isLoading: false };" \
  "    expect(selectCartSubtotal(state)).toBe(10);" \
  "  });" \
  "  it('floors 2x1 discount for odd quantities', () => {" \
  "    const discounts = getDiscounts([{ ...items[1], quantity: 3 } as any], [{ type: DiscountType['2x1'], eligibleItems: ['MUG'] } as any]);" \
  "    expect(discounts[0].subTotal).toBe(12);" \
  "  });" \
  "  it('subtracts discounts from subtotal in selectCartTotal', () => {" \
  "    const state: any = {" \
  "      items," \
  "      discountRules: [{ type: DiscountType['2x1'], eligibleItems: ['MUG'] }]," \
  "      cartItems: [{ id: 'MUG', quantity: 2 }]," \
  "      discountItems: []," \
  "      isLoading: false," \
  "    };" \
  "    expect(selectCartSubtotal(state)).toBe(24);" \
  "    expect(selectCartTotal(state)).toBe(12);" \
  "  });" \
  "});" \
  > /opt/tests/src/app/store/__tests__/placementops-subtotal.spec.ts

# Lock /opt/tests so the student 'node' user cannot read, list, or modify test files
RUN chown -R tester:tester /opt/tests \
 && chmod -R u=rX,go= /opt/tests \
 && rm -f /workspace/jest.config.js \
 && chown -R node:node /workspace

USER node
EXPOSE 9000
CMD ["npx", "parcel", "src/index.html", "--port", "9000", "--host", "0.0.0.0", "--no-autoinstall", "--no-cache"]
