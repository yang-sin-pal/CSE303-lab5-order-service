import express from "express";
import axios from "axios";
import db from "./db.js";
import { connectToBroker, publishMessage } from "./broker.js";

const app = express();
app.use(express.json());

// RabbitMQ
connectToBroker().catch((err) => console.error("Broker init error", err));

// Create order
app.post("/", async (req, res) => {
  // TODO: Implement order creation with the following steps:
  try {
    // 1. Validate request body:
    const { productId, quantity } = req.body;

    //    - Check productId exists
    if (!productId) {
      return res.status(400).json({ error: "productId is required" });
    }

    //    - Check quantity is positive
    if (!quantity || quantity <= 0) {
      return res.status(400).json({ error: "quantity must be positive" });
    }

    // 2. Call product service to verify product exists:
    const productServiceUrl =
      process.env.PRODUCT_SERVICE_URL || "http://product-service:8002";
    let product;
    try {
      //    - Use axios to GET product details
      const response = await axios.get(`${productServiceUrl}/${productId}`, {
        timeout: 5000,
      });
      product = response.data;
    } catch (err) {
      //    - Handle timeouts and errors
      if (err.response && err.response.status === 404) {
        return res.status(404).json({ error: "Product not found" });
      }
      console.error("Product service error:", err.message);
      return res.status(503).json({ error: "Product service unavailable" });
    }

    // 3. Insert order into database:
    //    - Add to orders table with PENDING status
    const result = await db.query(
      "INSERT INTO orders (product_id, quantity, status) VALUES ($1, $2, $3) RETURNING *",
      [productId, quantity, "PENDING"],
    );
    const order = result.rows[0];

    // 4. Publish order.created event to message broker:
    //    - Include order id, product details, quantity
    try {
      await publishMessage("order.created", {
        event: "ORDER_CREATED",
        orderId: order.id,
        productId: order.product_id,
        productTitle: product.title,
        quantity: order.quantity,
        status: order.status,
        createdAt: order.created_at,
      });
      console.log(`Published ORDER_CREATED event for order ${order.id}`);
    } catch (err) {
      console.error("Failed to publish ORDER_CREATED:", err.message);
    }

    // 5. Return success response with order details
    res.status(201).json(order);
  } catch (error) {
    console.error("Create order error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// List orders
app.get("/", async (_req, res) => {
  const r = await db.query("SELECT * FROM orders ORDER BY id DESC");
  res.json(r.rows);
});

// Get order by id
app.get("/:id", async (req, res) => {
  const id = Number(req.params.id);
  const r = await db.query("SELECT * FROM orders WHERE id = $1", [id]);
  if (r.rows.length === 0)
    return res.status(404).json({ error: "Order not found" });
  res.json(r.rows[0]);
});

const PORT = 8003;
app.listen(PORT, () => console.log(`Order Service running on ${PORT}`));
