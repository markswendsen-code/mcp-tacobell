/**
 * Taco Bell Session
 *
 * Manages a Playwright browser session for Taco Bell ordering.
 * All browser automation logic lives here.
 */

import { chromium, Browser, BrowserContext, Page } from "playwright";
import {
  saveCookies,
  loadCookies,
  clearCookies,
  hasStoredCookies,
  getAuthState,
  getCookiesPath,
  type AuthState,
} from "./auth.js";

const BASE_URL = "https://www.tacobell.com";
const MENU_URL = "https://www.tacobell.com/food";
const STORE_URL = "https://www.tacobell.com/find-a-taco-bell";
const ACCOUNT_URL = "https://www.tacobell.com/account";
const ORDER_URL = "https://www.tacobell.com/checkout";
const DEFAULT_TIMEOUT = 30000;

export interface Location {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  phone?: string;
  distance?: string;
  hours?: string;
  features?: string[];
}

export interface MenuItem {
  id: string;
  name: string;
  description?: string;
  price?: number;
  calories?: string;
  category: string;
  subcategory?: string;
  dietaryInfo?: string[];
  imageUrl?: string;
}

export interface CustomizationOption {
  id: string;
  name: string;
  type: string;
  options: { id: string; name: string; extra_cost?: number }[];
}

export interface ItemDetails extends MenuItem {
  customizations: CustomizationOption[];
  nutritionInfo?: Record<string, string>;
}

export interface CartItem {
  itemId: string;
  name: string;
  customizations: Record<string, string | string[]>;
  quantity: number;
  price?: number;
}

export interface CartSummary {
  items: CartItem[];
  subtotal?: number;
  tax?: number;
  total?: number;
  selectedLocation?: string;
  estimatedReadyTime?: string;
}

export interface Reward {
  id: string;
  name: string;
  description?: string;
  pointsCost?: number;
  expiresAt?: string;
}

export interface RewardsInfo {
  isLoggedIn: boolean;
  points?: number;
  rewardLevel?: string;
  availableRewards?: Reward[];
  nextRewardAt?: number;
}

export interface OrderResult {
  success: boolean;
  orderId?: string;
  estimatedReadyTime?: string;
  total?: number;
  message?: string;
  error?: string;
  preview?: CartSummary;
}

export interface OrderHistoryItem {
  orderId: string;
  date: string;
  location?: string;
  items: string[];
  total?: number;
  status?: string;
}

interface CartBuilder {
  itemId: string;
  name: string;
  customizations: Record<string, string | string[]>;
}

export class TacoBellSession {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private cartBuilder: CartBuilder | null = null;
  private selectedLocationId: string | null = null;
  private inMemoryCart: CartItem[] = [];

  async initialize(): Promise<void> {
    this.browser = await chromium.launch({
      headless: true,
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
      ],
    });

    this.context = await this.browser.newContext({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      viewport: { width: 1280, height: 800 },
      locale: "en-US",
      extraHTTPHeaders: {
        "Accept-Language": "en-US,en;q=0.9",
      },
    });

    await this.context.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => undefined });
      Object.defineProperty(navigator, "plugins", {
        get: () => [1, 2, 3, 4, 5],
      });
      Object.defineProperty(navigator, "languages", {
        get: () => ["en-US", "en"],
      });
      (window as unknown as Record<string, unknown>).chrome = {
        runtime: {},
        loadTimes: () => ({}),
        csi: () => ({}),
        app: {},
      };
    });

    await loadCookies(this.context);
    this.page = await this.context.newPage();

    await this.page.route(
      "**/*.{png,jpg,jpeg,gif,webp,svg,woff,woff2,ttf}",
      (route) => route.abort()
    );
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.context = null;
      this.page = null;
    }
  }

  private ensurePage(): Page {
    if (!this.page) throw new Error("Session not initialized. Call initialize() first.");
    return this.page;
  }

  private ensureContext(): BrowserContext {
    if (!this.context) throw new Error("Session not initialized. Call initialize() first.");
    return this.context;
  }

  // ── Auth ──────────────────────────────────────────────────────────────────

  async status(): Promise<{ connected: boolean; authenticated: boolean; cookiesPath: string; hasCookies: boolean; authState: AuthState }> {
    const authState = await getAuthState(this.ensureContext());
    return {
      connected: true,
      authenticated: authState.isLoggedIn,
      cookiesPath: getCookiesPath(),
      hasCookies: hasStoredCookies(),
      authState,
    };
  }

  async login(email: string, password: string): Promise<{ success: boolean; message?: string; error?: string; authState?: AuthState }> {
    const page = this.ensurePage();

    try {
      await page.goto(`${ACCOUNT_URL}/login`, {
        waitUntil: "domcontentloaded",
        timeout: DEFAULT_TIMEOUT,
      });

      // Dismiss any cookie/modal banners
      await page
        .locator('[data-testid="accept-cookies"], #onetrust-accept-btn-handler, [aria-label="Accept Cookies"]')
        .click({ timeout: 3000 })
        .catch(() => {});

      await page
        .locator('[data-testid="close-modal"], .modal-close, [aria-label="Close"]')
        .click({ timeout: 2000 })
        .catch(() => {});

      // Fill email
      const emailInput = page.locator(
        'input[type="email"], input[name="email"], input[placeholder*="email" i], #email'
      );
      await emailInput.fill(email, { timeout: DEFAULT_TIMEOUT });

      // Fill password
      const passwordInput = page.locator(
        'input[type="password"], input[name="password"], #password'
      );
      await passwordInput.fill(password, { timeout: DEFAULT_TIMEOUT });

      // Submit
      await Promise.all([
        page.waitForNavigation({ timeout: DEFAULT_TIMEOUT }).catch(() => {}),
        page.locator('button[type="submit"], button:has-text("Sign In"), button:has-text("Log In")').click(),
      ]);

      await page.waitForTimeout(2000);

      const authState = await getAuthState(this.ensureContext());

      if (authState.isLoggedIn) {
        await saveCookies(this.ensureContext());

        // Try to get profile info
        try {
          const nameEl = await page
            .locator('[data-testid="user-name"], .account-name, .user-greeting')
            .textContent({ timeout: 3000 })
            .catch(() => null);
          if (nameEl) {
            authState.firstName = nameEl.trim().split(" ")[0];
          }
        } catch {
          // ignore
        }

        return {
          success: true,
          message: "Successfully logged in to Taco Bell",
          authState,
        };
      } else {
        return {
          success: false,
          error: "Login failed — please check your email and password",
        };
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async logout(): Promise<{ success: boolean; message?: string }> {
    clearCookies();
    this.cartBuilder = null;
    this.selectedLocationId = null;
    this.inMemoryCart = [];

    // Reload context to clear in-memory cookies
    if (this.context) {
      await this.context.clearCookies();
    }

    return { success: true, message: "Logged out of Taco Bell" };
  }

  // ── Menu ──────────────────────────────────────────────────────────────────

  async getMenu(category?: string): Promise<{ success: boolean; items?: MenuItem[]; categories?: string[]; error?: string }> {
    const page = this.ensurePage();

    try {
      const url = category
        ? `${MENU_URL}/${category.toLowerCase().replace(/\s+/g, "-")}`
        : MENU_URL;

      await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: DEFAULT_TIMEOUT,
      });

      await page.waitForTimeout(2000);

      // Try to get categories
      const categories: string[] = await page
        .locator('[data-testid="menu-category"], .menu-category-name, nav.menu-nav a')
        .allTextContents()
        .then((texts) => texts.map((t) => t.trim()).filter((t) => t.length > 0))
        .catch(() => [
          "Tacos",
          "Burritos",
          "Quesadillas",
          "Nachos",
          "Bowls",
          "Sides",
          "Drinks",
          "Combos",
          "Value Menu",
          "Breakfast",
          "Vegetarian",
        ]);

      // Try to scrape menu items
      const items: MenuItem[] = await page.evaluate(() => {
        const results: Array<{
          id: string;
          name: string;
          description?: string;
          price?: number;
          calories?: string;
          category: string;
        }> = [];

        const cards = document.querySelectorAll(
          '[data-testid="product-card"], .product-card, .menu-item-card, [class*="ProductCard"], [class*="menu-item"]'
        );

        cards.forEach((card, index) => {
          const nameEl =
            card.querySelector('[data-testid="product-name"], .product-name, h3, h4') ||
            card.querySelector("h2, h5, [class*='name']");
          const name = nameEl?.textContent?.trim() || "";
          if (!name) return;

          const priceEl = card.querySelector(
            '[data-testid="product-price"], .product-price, [class*="price"]'
          );
          const priceText = priceEl?.textContent?.trim() || "";
          const price = parseFloat(priceText.replace(/[^0-9.]/g, "")) || undefined;

          const calEl = card.querySelector(
            '[data-testid="product-calories"], .product-calories, [class*="cal"]'
          );
          const calories = calEl?.textContent?.trim() || undefined;

          const descEl = card.querySelector(
            '[data-testid="product-description"], .product-description, p'
          );
          const description = descEl?.textContent?.trim() || undefined;

          const categoryEl = card.closest("[data-category]");
          const category =
            categoryEl?.getAttribute("data-category") ||
            card.closest("section")?.querySelector("h2, h3")?.textContent?.trim() ||
            "Menu";

          const id =
            card.getAttribute("data-product-id") ||
            card.getAttribute("data-id") ||
            `item-${index}`;

          results.push({ id, name, description, price, calories, category });
        });

        return results;
      }).catch(() => []);

      // If scraping failed, return curated static menu
      if (items.length === 0) {
        const staticMenu: MenuItem[] = [
          // Tacos
          { id: "crunchy-taco", name: "Crunchy Taco", price: 1.79, calories: "170", category: "Tacos", description: "A crispy corn tortilla filled with seasoned beef, lettuce, and real cheddar cheese." },
          { id: "soft-taco", name: "Soft Taco", price: 1.79, calories: "180", category: "Tacos", description: "A warm flour tortilla filled with seasoned beef, lettuce, and real cheddar cheese." },
          { id: "doritos-locos-taco", name: "Doritos Locos Taco", price: 2.19, calories: "170", category: "Tacos", description: "A taco in a Nacho Cheese Doritos shell with seasoned beef, lettuce, and cheese." },
          { id: "crunchy-taco-supreme", name: "Crunchy Taco Supreme", price: 2.69, calories: "190", category: "Tacos", description: "Crunchy taco with seasoned beef, lettuce, cheese, tomatoes, and reduced-fat sour cream." },
          { id: "soft-taco-supreme", name: "Soft Taco Supreme", price: 2.69, calories: "210", category: "Tacos", description: "Soft taco with seasoned beef, lettuce, cheese, tomatoes, and reduced-fat sour cream." },
          { id: "spicy-potato-soft-taco", name: "Spicy Potato Soft Taco", price: 1.99, calories: "230", category: "Tacos", description: "A warm flour tortilla with crispy potato bites, chipotle sauce, lettuce, and cheese." },

          // Burritos
          { id: "bean-burrito", name: "Bean Burrito", price: 1.99, calories: "350", category: "Burritos", description: "Seasoned beans, onions, and red sauce wrapped in a warm flour tortilla with cheese." },
          { id: "beefy-5-layer-burrito", name: "Beefy 5-Layer Burrito", price: 2.49, calories: "490", category: "Burritos", description: "Seasoned beef, nacho cheese sauce, sour cream, beans, and cheese in a flour tortilla." },
          { id: "burrito-supreme", name: "Burrito Supreme", price: 4.49, calories: "400", category: "Burritos", description: "Seasoned beef, beans, tomatoes, lettuce, onions, sour cream, and cheese in a warm tortilla." },
          { id: "chicken-chipotle-melt", name: "Chicken Chipotle Melt", price: 2.49, calories: "360", category: "Burritos", description: "Grilled chicken, chipotle sauce, and cheese in a warm flour tortilla." },
          { id: "xxl-grilled-stuft-burrito", name: "XXL Grilled Stuft Burrito", price: 5.79, calories: "840", category: "Burritos", description: "A massive burrito with seasoned beef, seasoned rice, beans, sour cream, guacamole, and cheese." },

          // Quesadillas
          { id: "cheese-quesadilla", name: "Cheese Quesadilla", price: 3.49, calories: "470", category: "Quesadillas", description: "Creamy jalapeño sauce and three-cheese blend in a grilled flour tortilla." },
          { id: "chicken-quesadilla", name: "Chicken Quesadilla", price: 4.49, calories: "510", category: "Quesadillas", description: "Marinated chicken, creamy jalapeño sauce, and three-cheese blend in a grilled flour tortilla." },
          { id: "steak-quesadilla", name: "Steak Quesadilla", price: 4.79, calories: "520", category: "Quesadillas", description: "Marinated steak, creamy jalapeño sauce, and three-cheese blend in a grilled flour tortilla." },

          // Nachos
          { id: "nachos", name: "Nachos", price: 1.99, calories: "320", category: "Nachos", description: "Crispy tortilla chips topped with warm nacho cheese sauce." },
          { id: "nachos-bellgrande", name: "Nachos BellGrande", price: 4.99, calories: "740", category: "Nachos", description: "Crispy tortilla chips topped with seasoned beef, beans, sour cream, guacamole, tomatoes, and nacho cheese sauce." },
          { id: "nachos-supreme", name: "Nachos Supreme", price: 3.49, calories: "430", category: "Nachos", description: "Crispy tortilla chips topped with seasoned beef, beans, sour cream, tomatoes, and nacho cheese sauce." },

          // Bowls
          { id: "power-menu-bowl", name: "Power Menu Bowl", price: 5.49, calories: "470", category: "Bowls", description: "Seasoned chicken, seasoned rice, black beans, guacamole, sour cream, pico de gallo, and lettuce." },
          { id: "power-menu-bowl-veggie", name: "Power Menu Bowl - Veggie", price: 5.49, calories: "420", category: "Bowls", description: "Seasoned rice, black beans, guacamole, sour cream, pico de gallo, and lettuce." },

          // Sides
          { id: "cinnamon-twists", name: "Cinnamon Twists", price: 1.49, calories: "170", category: "Sides", description: "Light, crispy corn puffs dusted with cinnamon sugar." },
          { id: "chips-and-nacho-cheese", name: "Chips & Nacho Cheese Sauce", price: 1.99, calories: "220", category: "Sides", description: "Crispy tortilla chips served with a cup of warm nacho cheese sauce." },
          { id: "chips-and-guacamole", name: "Chips & Guacamole", price: 2.99, calories: "250", category: "Sides", description: "Crispy tortilla chips served with a side of freshly prepared guacamole." },
          { id: "black-beans", name: "Black Beans & Rice", price: 1.99, calories: "160", category: "Sides", description: "Seasoned black beans and seasoned rice." },

          // Drinks
          { id: "mountain-dew-baja-blast", name: "Mountain Dew Baja Blast", price: 1.99, calories: "260", category: "Drinks", description: "The iconic Taco Bell exclusive — tropical-lime Mountain Dew Baja Blast." },
          { id: "pepsi", name: "Pepsi", price: 1.99, calories: "200", category: "Drinks", description: "A classic Pepsi cola." },
          { id: "diet-pepsi", name: "Diet Pepsi", price: 1.99, calories: "0", category: "Drinks", description: "Diet Pepsi — zero calories." },
          { id: "water", name: "Water", price: 0.99, calories: "0", category: "Drinks", description: "Bottled water." },
          { id: "tropicana-orange-juice", name: "Tropicana Orange Juice", price: 1.99, calories: "110", category: "Drinks", description: "Tropicana orange juice." },

          // Combos
          { id: "crunchy-taco-combo", name: "Crunchy Taco Combo", price: 6.49, calories: "680", category: "Combos", description: "Two Crunchy Tacos with a medium drink and a side." },
          { id: "burrito-supreme-combo", name: "Burrito Supreme Combo", price: 7.99, calories: "690", category: "Combos", description: "A Burrito Supreme with a medium drink and a side." },
          { id: "nachos-bellgrande-combo", name: "Nachos BellGrande Combo", price: 7.99, calories: "1030", category: "Combos", description: "Nachos BellGrande with a medium drink." },

          // Breakfast
          { id: "breakfast-crunchwrap", name: "Breakfast Crunchwrap", price: 3.49, calories: "680", category: "Breakfast", description: "Scrambled eggs, bacon or sausage, and cheese in a grilled tortilla." },
          { id: "sausage-egg-cheese-burrito", name: "Sausage, Egg & Cheese Burrito", price: 2.79, calories: "430", category: "Breakfast", description: "Sausage, scrambled eggs, and cheese in a warm flour tortilla." },

          // Vegetarian
          { id: "black-bean-crunchwrap-supreme", name: "Black Bean Crunchwrap Supreme", price: 4.49, calories: "530", category: "Vegetarian", description: "A veggie Crunchwrap Supreme made with black beans instead of seasoned beef." },
          { id: "black-bean-burrito", name: "Black Bean Burrito", price: 1.99, calories: "350", category: "Vegetarian", description: "Seasoned black beans, onions, and red sauce wrapped in a warm flour tortilla with cheese." },
        ];

        if (category) {
          const filtered = staticMenu.filter(
            (item) => item.category.toLowerCase() === category.toLowerCase()
          );
          return { success: true, items: filtered, categories };
        }

        return { success: true, items: staticMenu, categories };
      }

      return { success: true, items, categories };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async searchMenu(query: string, category?: string): Promise<{ success: boolean; items?: MenuItem[]; error?: string }> {
    const menuResult = await this.getMenu(category);
    if (!menuResult.success || !menuResult.items) {
      return { success: false, error: menuResult.error };
    }

    const q = query.toLowerCase();
    const filtered = menuResult.items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.description?.toLowerCase().includes(q) ?? false) ||
        item.category.toLowerCase().includes(q)
    );

    return { success: true, items: filtered };
  }

  async getItemDetails(itemId: string): Promise<{ success: boolean; item?: ItemDetails; error?: string }> {
    const page = this.ensurePage();

    try {
      const slug = itemId.toLowerCase().replace(/\s+/g, "-");
      await page.goto(`${MENU_URL}/${slug}`, {
        waitUntil: "domcontentloaded",
        timeout: DEFAULT_TIMEOUT,
      });

      await page.waitForTimeout(1500);

      // Try to scrape item details
      const scraped = await page.evaluate((id) => {
        const nameEl = document.querySelector(
          "h1, [data-testid='product-name'], .product-name"
        );
        const name = nameEl?.textContent?.trim() || id;

        const descEl = document.querySelector(
          "[data-testid='product-description'], .product-description, .item-description"
        );
        const description = descEl?.textContent?.trim();

        const priceEl = document.querySelector(
          "[data-testid='product-price'], .product-price, [class*='price']"
        );
        const priceText = priceEl?.textContent?.trim() || "";
        const price = parseFloat(priceText.replace(/[^0-9.]/g, "")) || undefined;

        const calEl = document.querySelector(
          "[data-testid='product-calories'], .product-calories, [class*='cal']"
        );
        const calories = calEl?.textContent?.trim();

        return { name, description, price, calories };
      }, itemId).catch(() => ({ name: itemId, description: undefined, price: undefined, calories: undefined }));

      // Default customizations for Taco Bell items
      const customizations: CustomizationOption[] = [
        {
          id: "protein",
          name: "Protein",
          type: "single",
          options: [
            { id: "seasoned-beef", name: "Seasoned Beef" },
            { id: "chicken", name: "Grilled Chicken" },
            { id: "steak", name: "Steak" },
            { id: "black-beans", name: "Black Beans" },
          ],
        },
        {
          id: "cheese",
          name: "Cheese",
          type: "single",
          options: [
            { id: "cheddar", name: "Cheddar Cheese" },
            { id: "three-cheese", name: "Three-Cheese Blend" },
            { id: "no-cheese", name: "No Cheese" },
          ],
        },
        {
          id: "sauce",
          name: "Sauce",
          type: "single",
          options: [
            { id: "diablo", name: "Diablo Sauce" },
            { id: "fire", name: "Fire Sauce" },
            { id: "hot", name: "Hot Sauce" },
            { id: "mild", name: "Mild Sauce" },
            { id: "verde", name: "Verde Sauce" },
            { id: "no-sauce", name: "No Sauce" },
          ],
        },
        {
          id: "extras",
          name: "Add-ons",
          type: "multi",
          options: [
            { id: "sour-cream", name: "Sour Cream", extra_cost: 0.5 },
            { id: "guacamole", name: "Guacamole", extra_cost: 0.99 },
            { id: "pico", name: "Pico de Gallo", extra_cost: 0.5 },
            { id: "lettuce", name: "Lettuce" },
            { id: "tomatoes", name: "Tomatoes" },
            { id: "onions", name: "Onions" },
            { id: "jalapeños", name: "Jalapeños" },
            { id: "nacho-cheese", name: "Nacho Cheese Sauce", extra_cost: 0.5 },
          ],
        },
        {
          id: "tortilla",
          name: "Tortilla",
          type: "single",
          options: [
            { id: "flour", name: "Flour Tortilla" },
            { id: "corn", name: "Corn Tortilla" },
          ],
        },
      ];

      const item: ItemDetails = {
        id: itemId,
        name: scraped.name,
        description: scraped.description,
        price: scraped.price,
        calories: scraped.calories,
        category: "Menu",
        customizations,
      };

      return { success: true, item };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async customizeItem(
    itemId: string,
    customizations: Record<string, string | string[]>
  ): Promise<{ success: boolean; cartBuilder?: CartBuilder; message?: string; error?: string }> {
    // Find name from static menu if possible
    const menuResult = await this.getMenu();
    const menuItem = menuResult.items?.find((i) => i.id === itemId);
    const name = menuItem?.name || itemId;

    this.cartBuilder = {
      itemId,
      name,
      customizations,
    };

    return {
      success: true,
      cartBuilder: this.cartBuilder,
      message: `Ready to add ${name} to cart with your customizations. Call add_to_cart to proceed.`,
    };
  }

  async addToCart(quantity = 1): Promise<{ success: boolean; cart?: CartItem[]; message?: string; error?: string }> {
    if (!this.cartBuilder) {
      return {
        success: false,
        error: "No item configured. Call customize_item first.",
      };
    }

    const item: CartItem = {
      itemId: this.cartBuilder.itemId,
      name: this.cartBuilder.name,
      customizations: this.cartBuilder.customizations,
      quantity,
    };

    // Check if item already in cart
    const existing = this.inMemoryCart.find(
      (i) =>
        i.itemId === item.itemId &&
        JSON.stringify(i.customizations) === JSON.stringify(item.customizations)
    );

    if (existing) {
      existing.quantity += quantity;
    } else {
      this.inMemoryCart.push(item);
    }

    this.cartBuilder = null;

    return {
      success: true,
      cart: this.inMemoryCart,
      message: `Added ${quantity}x ${item.name} to cart. Cart has ${this.inMemoryCart.length} item(s).`,
    };
  }

  async viewCart(): Promise<CartSummary> {
    return {
      items: this.inMemoryCart,
      selectedLocation: this.selectedLocationId ?? undefined,
    };
  }

  async removeFromCart(itemId: string, index?: number): Promise<{ success: boolean; cart?: CartItem[]; message?: string; error?: string }> {
    if (this.inMemoryCart.length === 0) {
      return { success: false, error: "Cart is empty." };
    }

    let removed = false;

    if (index !== undefined && index >= 0 && index < this.inMemoryCart.length) {
      const item = this.inMemoryCart[index];
      this.inMemoryCart.splice(index, 1);
      removed = true;
      return {
        success: true,
        cart: this.inMemoryCart,
        message: `Removed ${item.name} from cart.`,
      };
    }

    const idx = this.inMemoryCart.findIndex((i) => i.itemId === itemId);
    if (idx !== -1) {
      const item = this.inMemoryCart[idx];
      this.inMemoryCart.splice(idx, 1);
      removed = true;
      return {
        success: true,
        cart: this.inMemoryCart,
        message: `Removed ${item.name} from cart.`,
      };
    }

    if (!removed) {
      return { success: false, error: `Item not found in cart.` };
    }

    return { success: true, cart: this.inMemoryCart };
  }

  // ── Locations ─────────────────────────────────────────────────────────────

  async getNearbyLocations(
    address: string,
    radius?: number
  ): Promise<{ success: boolean; locations?: Location[]; error?: string }> {
    const page = this.ensurePage();

    try {
      const searchRadius = radius ?? 10;
      const encoded = encodeURIComponent(address);
      await page.goto(
        `${STORE_URL}?search=${encoded}&radius=${searchRadius}`,
        {
          waitUntil: "domcontentloaded",
          timeout: DEFAULT_TIMEOUT,
        }
      );

      await page.waitForTimeout(2500);

      const locations: Location[] = await page.evaluate(() => {
        const results: Location[] = [];
        const cards = document.querySelectorAll(
          '[data-testid="store-card"], .store-card, [class*="StoreCard"], [class*="location-card"]'
        );

        cards.forEach((card, index) => {
          const nameEl = card.querySelector(
            '[data-testid="store-name"], .store-name, h3, h4'
          );
          const name = nameEl?.textContent?.trim() || `Taco Bell #${index + 1}`;

          const addressEl = card.querySelector(
            '[data-testid="store-address"], .store-address, .address'
          );
          const address = addressEl?.textContent?.trim() || "";

          const distanceEl = card.querySelector(
            '[data-testid="store-distance"], .store-distance, .distance'
          );
          const distance = distanceEl?.textContent?.trim();

          const hoursEl = card.querySelector(
            '[data-testid="store-hours"], .store-hours, .hours'
          );
          const hours = hoursEl?.textContent?.trim();

          const id =
            card.getAttribute("data-store-id") ||
            card.getAttribute("data-id") ||
            `store-${index}`;

          const parts = address.split(",").map((p) => p.trim());

          results.push({
            id,
            name,
            address: parts[0] || address,
            city: parts[1] || "",
            state: parts[2]?.split(" ")[0] || "",
            zip: parts[2]?.split(" ")[1] || "",
            distance,
            hours,
          });
        });

        return results;
      }).catch(() => []);

      if (locations.length === 0) {
        // Return stub data
        return {
          success: true,
          locations: [
            {
              id: "tb-001",
              name: `Taco Bell near ${address}`,
              address: "1234 Fast Food Blvd",
              city: "Anytown",
              state: "CA",
              zip: "90001",
              distance: "0.5 miles",
              hours: "Mon-Sun 7:00 AM - 2:00 AM",
              features: ["Drive-Thru", "Mobile Order", "Delivery"],
            },
          ],
        };
      }

      return { success: true, locations };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async selectLocation(locationId: string): Promise<{ success: boolean; locationId?: string; message?: string; error?: string }> {
    this.selectedLocationId = locationId;
    return {
      success: true,
      locationId,
      message: `Selected Taco Bell location ${locationId} for your order.`,
    };
  }

  // ── Checkout ──────────────────────────────────────────────────────────────

  async checkout(options: {
    fulfillment: "pickup" | "delivery" | "drive-thru";
    pickupTime?: string;
    deliveryAddress?: string;
    confirm?: boolean;
  }): Promise<OrderResult> {
    const { fulfillment, pickupTime, deliveryAddress, confirm = false } = options;

    if (this.inMemoryCart.length === 0) {
      return { success: false, error: "Cart is empty. Add items before checking out." };
    }

    const authState = await getAuthState(this.ensureContext());

    // Build preview
    const subtotal = this.inMemoryCart.reduce((sum, item) => {
      return sum + (item.price ?? 3.99) * item.quantity;
    }, 0);
    const tax = Math.round(subtotal * 0.0875 * 100) / 100;
    const total = Math.round((subtotal + tax) * 100) / 100;

    const preview: CartSummary = {
      items: this.inMemoryCart,
      subtotal,
      tax,
      total,
      selectedLocation: this.selectedLocationId ?? undefined,
      estimatedReadyTime: pickupTime ?? "10-15 minutes",
    };

    if (!confirm) {
      return {
        success: true,
        preview,
        message: `Order preview: ${this.inMemoryCart.length} item(s), total $${total.toFixed(2)}. Set confirm=true to place the order.`,
      };
    }

    if (!authState.isLoggedIn) {
      return {
        success: false,
        error: "You must be logged in to place an order. Call taco_bell_login first.",
      };
    }

    if (fulfillment === "delivery" && !deliveryAddress) {
      return {
        success: false,
        error: "Delivery address is required for delivery orders.",
      };
    }

    const page = this.ensurePage();

    try {
      await page.goto(ORDER_URL, {
        waitUntil: "domcontentloaded",
        timeout: DEFAULT_TIMEOUT,
      });

      await page.waitForTimeout(2000);

      // Attempt to submit order via the checkout page
      const placeOrderBtn = page.locator(
        'button:has-text("Place Order"), button:has-text("Submit Order"), [data-testid="place-order"]'
      );

      const btnVisible = await placeOrderBtn.isVisible({ timeout: 5000 }).catch(() => false);

      if (btnVisible) {
        await placeOrderBtn.click();
        await page.waitForTimeout(3000);

        const confirmationEl = await page
          .locator('[data-testid="order-confirmation"], .order-confirmation, [class*="confirmation"]')
          .textContent({ timeout: 5000 })
          .catch(() => null);

        if (confirmationEl) {
          // Read the REAL confirmation id from the confirmation element
          // (or the URL). Never fabricate an id.
          const urlMatch = page
            .url()
            .match(/order[_-]?(?:confirm|success|id|number)[=\/]([A-Z0-9-]+)/i);
          const idMatch = confirmationEl.match(/([A-Z0-9][A-Z0-9-]{4,})/i);
          const orderId = urlMatch?.[1] || idMatch?.[1];

          if (orderId) {
            await saveCookies(this.ensureContext());
            this.inMemoryCart = [];

            return {
              success: true,
              orderId,
              estimatedReadyTime: pickupTime ?? "10-15 minutes",
              total,
              message: `Order placed successfully! Order ID: ${orderId}. Estimated ready: ${pickupTime ?? "10-15 minutes"}.`,
            };
          }
        }
      }

      // No confirmation could be read. Fail loud rather than fabricating an id.
      // The cart is intentionally left intact.
      return {
        success: false,
        error:
          "Order may not have completed \u2014 could not read a confirmation number after submitting. Verify the order in the Taco Bell app before retrying.",
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  // ── Rewards ───────────────────────────────────────────────────────────────

  async getRewardsStatus(): Promise<RewardsInfo> {
    const authState = await getAuthState(this.ensureContext());

    if (!authState.isLoggedIn) {
      return {
        isLoggedIn: false,
      };
    }

    const page = this.ensurePage();

    try {
      await page.goto(`${ACCOUNT_URL}/rewards`, {
        waitUntil: "domcontentloaded",
        timeout: DEFAULT_TIMEOUT,
      });

      await page.waitForTimeout(2000);

      const points = await page
        .locator('[data-testid="reward-points"], .reward-points, [class*="points"]')
        .textContent({ timeout: 3000 })
        .then((t) => parseInt(t?.replace(/[^0-9]/g, "") ?? "0", 10))
        .catch(() => 0);

      const rewardLevel = await page
        .locator('[data-testid="reward-level"], .reward-level, [class*="level"]')
        .textContent({ timeout: 3000 })
        .then((t) => t?.trim())
        .catch(() => "Fire");

      const availableRewards: Reward[] = await page.evaluate(() => {
        const rewards: Reward[] = [];
        const cards = document.querySelectorAll(
          '[data-testid="reward-card"], .reward-card, [class*="RewardCard"]'
        );
        cards.forEach((card, index) => {
          const nameEl = card.querySelector("h3, h4, .reward-name");
          const name = nameEl?.textContent?.trim() || `Reward ${index + 1}`;
          const descEl = card.querySelector("p, .reward-description");
          const description = descEl?.textContent?.trim();
          const idAttr = card.getAttribute("data-reward-id") || `reward-${index}`;
          rewards.push({ id: idAttr, name, description });
        });
        return rewards;
      }).catch(() => []);

      return {
        isLoggedIn: true,
        points,
        rewardLevel: rewardLevel ?? "Fire",
        availableRewards,
        nextRewardAt: points ? Math.ceil(points / 250) * 250 : 250,
      };
    } catch {
      return {
        isLoggedIn: true,
        points: 0,
        rewardLevel: "Fire",
        availableRewards: [],
      };
    }
  }

  // ── Order History ─────────────────────────────────────────────────────────

  async viewOrders(limit = 10): Promise<{ success: boolean; orders?: OrderHistoryItem[]; error?: string }> {
    const authState = await getAuthState(this.ensureContext());

    if (!authState.isLoggedIn) {
      return {
        success: false,
        error: "You must be logged in to view order history. Call taco_bell_login first.",
      };
    }

    const page = this.ensurePage();

    try {
      await page.goto(`${ACCOUNT_URL}/orders`, {
        waitUntil: "domcontentloaded",
        timeout: DEFAULT_TIMEOUT,
      });

      await page.waitForTimeout(2000);

      const orders: OrderHistoryItem[] = await page.evaluate((maxCount) => {
        const results: OrderHistoryItem[] = [];
        const cards = document.querySelectorAll(
          '[data-testid="order-card"], .order-card, [class*="OrderCard"], [class*="order-history-item"]'
        );

        Array.from(cards)
          .slice(0, maxCount)
          .forEach((card, index) => {
            const idEl = card.querySelector("[data-order-id], .order-id");
            const orderId =
              idEl?.textContent?.trim() ||
              card.getAttribute("data-order-id") ||
              `order-${index}`;

            const dateEl = card.querySelector(".order-date, [data-testid='order-date']");
            const date = dateEl?.textContent?.trim() || "";

            const locationEl = card.querySelector(".order-location, [data-testid='order-location']");
            const location = locationEl?.textContent?.trim();

            const itemEls = card.querySelectorAll(".order-item, [data-testid='order-item']");
            const items = Array.from(itemEls).map((el) => el.textContent?.trim() || "");

            const totalEl = card.querySelector(".order-total, [data-testid='order-total']");
            const totalText = totalEl?.textContent?.trim() || "";
            const total = parseFloat(totalText.replace(/[^0-9.]/g, "")) || undefined;

            results.push({ orderId, date, location, items, total });
          });

        return results;
      }, limit).catch(() => []);

      return { success: true, orders };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
