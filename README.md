<<<<<<< HEAD
# 🍽️ Twiggy Genie – AI-Powered Food Ordering Assistant

Twiggy Genie is an AI-powered food ordering assistant that helps users discover restaurants, explore food items, apply dietary preferences, manage shopping carts, and preview orders through a conversational chat interface.

The application integrates **Google Gemini AI** and the **Model Context Protocol (MCP)** to provide an intelligent food discovery and ordering experience.

## 🚀 Key Features

- **AI-Powered Chatbot:** Interact with the assistant using natural language.
- **Restaurant Discovery:** Search restaurants and food items.
- **Smart Food Search:** Find dishes based on cuisine, preferences, and budget.
- **Dietary Preferences:** Filter vegetarian and other dietary options.
- **Allergen Awareness:** Apply allergen restrictions when searching for food.
- **Budget Filtering:** Discover food within your specified budget.
- **Shopping Cart:** Add, remove, and update food quantities.
- **Order Preview:** Review order details before confirmation.
- **Order Tracking:** Track simulated order status.
- **MCP Integration:** Expose food-ordering capabilities through MCP tools.

## 🛠️ Technologies Used

| Technology | Purpose |
|---|---|
| Node.js | Backend runtime |
| TypeScript | Application development |
| Google Gemini AI | AI-powered conversations |
| MCP | Model Context Protocol integration |
| PGlite | Embedded PostgreSQL database |
| HTML, CSS, JavaScript | Frontend development |
| npm | Package management |

## 📋 Requirements

- Windows 10 or Windows 11
- Node.js 22 or later
- npm
- Visual Studio Code (recommended)
- Google Gemini API key

## ⚙️ Installation and Setup

### Step 1: Clone the Repository

```bash
git clone https://github.com/Badhavath-Ashokkumar/Twiggy-Genie.git
```

### Step 2: Open the Project Folder

```powershell
cd Twiggy-Genie
```

### Step 3: Install Dependencies

```powershell
npm install
```

### Step 4: Configure Gemini API

Create a `.env` file by copying the example configuration:

```powershell
Copy-Item .env.example .env
```

Open the `.env` file and add your Gemini API key:

```env
LLM_API_KEY=YOUR_GEMINI_API_KEY
```

Get your API key from:

https://aistudio.google.com/apikey

**Important:** Never upload your `.env` file or API key to GitHub.

## ▶️ How to Run the Project on Windows

### Step 1: Allow Scripts for the Current PowerShell Session

Open PowerShell inside the project folder and execute:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```

If PowerShell asks for confirmation, enter:

```text
Y
```

This setting applies only to the current PowerShell session.

### Step 2: Start Twiggy Genie

Execute:

```powershell
npm run dev
```

Wait until the server starts successfully.

Expected terminal output:

```text
Twiggy Genie on http://localhost:3000
```

### Step 3: Open the Application

Open your web browser and visit:

http://localhost:3000

Twiggy Genie is now running locally.

### Alternative Execution Command

If PowerShell blocks the npm script, use:

```powershell
npm.cmd run dev
```

## 🧪 Testing

Run TypeScript checks:

```powershell
npm run typecheck
```

Run automated tests:

```powershell
npm test
```

Run AI evaluation tests:

```powershell
npm run evals
```

AI evaluations require a working Gemini API key.

## 💬 Example AI Queries

Try the following prompts in the chat interface:

1. Find vegetarian restaurants in Hyderabad.
2. Show me vegetarian food under ₹300.
3. Find vegetarian curd rice under ₹200, no peanuts.
4. Find paneer dishes within my budget.
5. Add a dish to my shopping cart.
6. Show my cart and order summary.

## 🔌 API Endpoints

| Endpoint | Description |
|---|---|
| `GET /healthz` | Application health check |
| `GET /api/cities` | Retrieve available cities |
| `GET /api/discover` | Search restaurants and dishes |
| `POST /api/cart/:dishId` | Add food to cart |
| `GET /api/status` | Check runtime configuration |
| `POST /api/chat` | AI chat interface |
| `POST /mcp` | MCP server endpoint |

## 📂 Project Structure

```text
Twiggy-Genie/
│
├── src/
│   ├── agent/
│   ├── mcp/
│   ├── services/
│   ├── domain/
│   └── data/
│
├── public/
├── data/
├── tests/
├── evals/
├── scripts/
│
├── .env.example
├── .gitignore
├── package.json
├── README.md
└── render.yaml
```

## ⚠️ Demo Limitations

- The included restaurant catalogue contains synthetic sample data.
- Restaurant prices, ratings, availability, and menus are illustrative.
- Orders and delivery statuses are simulated.
- There is no real payment gateway or restaurant delivery integration.
- Food images are illustrative and may not represent the exact dishes.

Do not use this demonstration application for real payments or actual food delivery.

## 🔮 Future Enhancements

- Real restaurant and menu integrations.
- Advanced AI food recommendations.
- Improved personalized discovery.
- Real-time restaurant availability.
- Payment gateway integration.
- Delivery partner integration.
- Location-aware restaurant recommendations.
- Advanced multi-agent food ordering workflows.

## 👨‍💻 Developer

**Badhavath Ashok Kumar**

B.Tech – Computer Science and Engineering

GitHub: https://github.com/Badhavath-Ashokkumar

## 📄 License

This project is developed for educational, demonstration, and AI engineering purposes.
=======
# Twiggy-Genie
AI-powered food ordering assistant using Gemini AI and Model Context Protocol (MCP)
>>>>>>> 1189ce3d64a64332d6a5a0c27655a79d7b5a2483
