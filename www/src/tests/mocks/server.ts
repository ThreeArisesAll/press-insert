import { setupServer } from "msw/node";
import { beforeAll, afterEach, afterAll } from "vitest";
import { handlers } from "./handlers";

// 设置 MSW 服务器用于测试
export const server = setupServer(...handlers);

// 在所有测试开始前启动服务器
beforeAll(() => server.listen());

// 在每个测试后重置处理器
afterEach(() => server.resetHandlers());

// 在所有测试结束后关闭服务器
afterAll(() => server.close());
