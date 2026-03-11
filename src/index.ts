#!/usr/bin/env node

/**
 * Strider Labs Taco Bell MCP Server
 *
 * MCP server that gives AI agents the ability to browse the Taco Bell menu,
 * customize items, find nearby locations, manage a cart, place orders,
 * check Taco Bell Rewards, and view order history.
 * https://striderlabs.ai
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { TacoBellSession } from "./session.js";

const server = new Server(
  { name: "strider-tacobell", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

// Singleton session
let session: TacoBellSession | null = null;

async function getSession(): Promise<TacoBellSession> {
  if (!session) {
    session = new TacoBellSession();
    await session.initialize();
  }
  return session;
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    // ── Auth & Status ──────────────────────────────────────────────────────
    {
      name: "taco_bell_status",
      description:
        "Check connection status and whether you are logged in to Taco Bell. Call this first to verify authentication before ordering.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "taco_bell_login",
      description:
        "Authenticate with your Taco Bell account using email and password. Required to place orders, access Taco Bell Rewards, and view order history.",
      inputSchema: {
        type: "object",
        properties: {
          email: { type: "string", description: "Taco Bell account email address" },
          password: { type: "string", description: "Taco Bell account password" },
        },
        required: ["email", "password"],
      },
    },
    {
      name: "taco_bell_logout",
      description:
        "Log out of Taco Bell by clearing stored session cookies. Use this to reset authentication state.",
      inputSchema: { type: "object", properties: {} },
    },

    // ── Menu ──────────────────────────────────────────────────────────────
    {
      name: "get_menu",
      description:
        "Get the full Taco Bell menu or filter by category. Returns all items with names, prices, and calorie counts. Categories include: Tacos, Burritos, Quesadillas, Nachos, Bowls, Sides, Drinks, Combos, Breakfast, Vegetarian.",
      inputSchema: {
        type: "object",
        properties: {
          category: {
            type: "string",
            description:
              "Optional category filter (e.g., 'Tacos', 'Burritos', 'Quesadillas', 'Nachos', 'Bowls', 'Sides', 'Drinks', 'Combos', 'Breakfast', 'Vegetarian')",
          },
        },
      },
    },
    {
      name: "search_menu",
      description:
        "Search the Taco Bell menu by name or keyword. Returns matching items with prices and calorie counts.",
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Search term (e.g., 'taco', 'burrito', 'nachos', 'chicken', 'vegetarian')",
          },
          category: {
            type: "string",
            description:
              "Optional category to narrow the search (e.g., 'Tacos', 'Burritos', 'Drinks')",
          },
        },
        required: ["query"],
      },
    },
    {
      name: "get_item_details",
      description:
        "Get full details for a menu item including all available customization options (protein, cheese, sauce, add-ons, tortilla type, etc.).",
      inputSchema: {
        type: "object",
        properties: {
          itemId: {
            type: "string",
            description: "Item ID from get_menu or search_menu results (e.g., 'crunchy-taco', 'bean-burrito', 'nachos-bellgrande')",
          },
        },
        required: ["itemId"],
      },
    },

    // ── Customization & Cart ───────────────────────────────────────────────
    {
      name: "customize_item",
      description:
        "Build a customized Taco Bell item. Specify the item ID and your customization choices. Call add_to_cart afterwards to add it to your cart.",
      inputSchema: {
        type: "object",
        properties: {
          itemId: {
            type: "string",
            description: "Item ID from get_menu or search_menu results",
          },
          customizations: {
            type: "object",
            description:
              "Key-value pairs of customizations. Examples: { \"protein\": \"chicken\", \"cheese\": \"three-cheese\", \"sauce\": \"fire\", \"extras\": [\"sour-cream\", \"guacamole\"], \"tortilla\": \"flour\" }",
            additionalProperties: true,
          },
        },
        required: ["itemId"],
      },
    },
    {
      name: "add_to_cart",
      description:
        "Add the currently customized item to your cart. Call customize_item first. Optionally specify quantity.",
      inputSchema: {
        type: "object",
        properties: {
          quantity: {
            type: "number",
            description: "Number of this item to add (default: 1)",
          },
        },
      },
    },
    {
      name: "view_cart",
      description:
        "View all items currently in your cart with customizations, quantities, and pricing. Also shows the selected pickup location.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "remove_from_cart",
      description:
        "Remove an item from your cart by item ID or cart index.",
      inputSchema: {
        type: "object",
        properties: {
          itemId: {
            type: "string",
            description: "Item ID to remove from cart",
          },
          index: {
            type: "number",
            description: "Cart position index (0-based) to remove — useful if you have the same item multiple times",
          },
        },
        required: ["itemId"],
      },
    },

    // ── Locations ─────────────────────────────────────────────────────────
    {
      name: "get_nearby_locations",
      description:
        "Find nearby Taco Bell locations by address or zip code. Returns location names, addresses, hours, and available features (drive-thru, delivery, mobile order).",
      inputSchema: {
        type: "object",
        properties: {
          address: {
            type: "string",
            description:
              "Address, city, or zip code to search near (e.g., '90001', '123 Main St, Los Angeles CA')",
          },
          radius: {
            type: "number",
            description: "Search radius in miles (default: 10)",
          },
        },
        required: ["address"],
      },
    },

    // ── Checkout ──────────────────────────────────────────────────────────
    {
      name: "checkout",
      description:
        "Checkout and place your Taco Bell order. Set confirm=false to preview the order first, confirm=true to actually place it. Requires being logged in to confirm.",
      inputSchema: {
        type: "object",
        properties: {
          fulfillment: {
            type: "string",
            description: "Order fulfillment method",
            enum: ["pickup", "delivery", "drive-thru"],
          },
          pickupTime: {
            type: "string",
            description: "Desired pickup time (e.g., 'ASAP', '6:30 PM')",
          },
          deliveryAddress: {
            type: "string",
            description: "Delivery address (required if fulfillment is 'delivery')",
          },
          confirm: {
            type: "boolean",
            description: "Set true to place the order, false to preview only (default: false)",
          },
        },
        required: ["fulfillment"],
      },
    },

    // ── Rewards ───────────────────────────────────────────────────────────
    {
      name: "get_rewards_status",
      description:
        "Check your Taco Bell Rewards points balance, reward level, and available rewards you can redeem. Requires being logged in.",
      inputSchema: { type: "object", properties: {} },
    },

    // ── Order History ─────────────────────────────────────────────────────
    {
      name: "view_orders",
      description:
        "View your past Taco Bell orders including items, dates, locations, and totals. Requires being logged in.",
      inputSchema: {
        type: "object",
        properties: {
          limit: {
            type: "number",
            description: "Maximum number of past orders to return (default: 10)",
          },
        },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const a = (args ?? {}) as Record<string, unknown>;

  const wrap = (result: unknown, isError = false) => ({
    content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
    ...(isError ? { isError: true } : {}),
  });

  try {
    const s = await getSession();

    switch (name) {
      case "taco_bell_status":
        return wrap(await s.status());

      case "taco_bell_login":
        return wrap(await s.login(a.email as string, a.password as string));

      case "taco_bell_logout":
        return wrap(await s.logout());

      case "get_menu":
        return wrap(await s.getMenu(a.category as string | undefined));

      case "search_menu":
        return wrap(
          await s.searchMenu(
            a.query as string,
            a.category as string | undefined
          )
        );

      case "get_item_details":
        return wrap(await s.getItemDetails(a.itemId as string));

      case "customize_item":
        return wrap(
          await s.customizeItem(
            a.itemId as string,
            (a.customizations as Record<string, string | string[]>) ?? {}
          )
        );

      case "add_to_cart":
        return wrap(await s.addToCart((a.quantity as number) || 1));

      case "view_cart":
        return wrap(await s.viewCart());

      case "remove_from_cart":
        return wrap(
          await s.removeFromCart(
            a.itemId as string,
            a.index as number | undefined
          )
        );

      case "get_nearby_locations":
        return wrap(
          await s.getNearbyLocations(
            a.address as string,
            a.radius as number | undefined
          )
        );

      case "checkout":
        return wrap(
          await s.checkout({
            fulfillment: a.fulfillment as "pickup" | "delivery" | "drive-thru",
            pickupTime: a.pickupTime as string | undefined,
            deliveryAddress: a.deliveryAddress as string | undefined,
            confirm: (a.confirm as boolean) || false,
          })
        );

      case "get_rewards_status":
        return wrap(await s.getRewardsStatus());

      case "view_orders":
        return wrap(await s.viewOrders((a.limit as number) || 10));

      default:
        return wrap({ success: false, error: `Unknown tool: ${name}` }, true);
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return wrap({ success: false, error: msg }, true);
  }
});

// Cleanup on exit
async function shutdown() {
  if (session) {
    await session.close();
  }
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Strider Taco Bell MCP server running");
}

main().catch(console.error);
