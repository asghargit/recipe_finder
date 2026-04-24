import { DynamoDBClient } from "@aws-sdk/client-dynamodb"; // code to connect dynamo DB to this Lambda
import { DynamoDBDocumentClient, ScanCommand, PutCommand } from "@aws-sdk/lib-dynamodb";

const client = new DynamoDBClient({ region: "eu-north-1" });
const dynamo = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true }
});

//  CORS headers added to every response without whom the connection will be refused
// as in the fronend and backend will not be considered as same origin and refuse to read responses from one another
// same works for the  Mistral API as well 
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

// Helper: always return the same shape 
function respond(statusCode, payload) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", ...CORS },
    body: JSON.stringify(payload)
  };
}

// Helper: normalise ingredients from DynamoDB 
function normalizeIngredients(value) {
  if (!value) return [];

  if (Array.isArray(value)) {
    return value.map(v => String(v).toLowerCase().trim());
  }

  if (value.L && Array.isArray(value.L)) {
    return value.L
      .map(v => v?.S)
      .filter(Boolean)
      .map(v => String(v).toLowerCase().trim());
  }

  return [];
}

// Main handler
export const handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return respond(200, {});
  }

  try {
    const body = typeof event.body === "string"
      ? JSON.parse(event.body)
      : (event.body ?? event);

    const ingredients = Array.isArray(body?.ingredients)
      ? body.ingredients.map(i => String(i).toLowerCase().trim()).filter(Boolean) // seperating each word in the text and mapping each one of them.
      : [];

    if (ingredients.length === 0) {
      return respond(400, { error: "No ingredients provided" });
    }

    const tableName = process.env.RECIPES_TABLE;
    if (!tableName) {
      throw new Error("RECIPES_TABLE env var is missing");
    }

    const scanResult = await dynamo.send(
      new ScanCommand({ TableName: tableName })
    );

    const items = scanResult.Items || [];

    const matched = items.find(item => {
      const recipeIngredients = normalizeIngredients(item.ingredients);
      return ingredients.every(ing => recipeIngredients.includes(ing));
    });

    if (matched) {
      return respond(200, {
        source: "dynamodb",
        recipe: {
          name: matched.name,
          ingredients: normalizeIngredients(matched.ingredients),
          instructions: matched.instructions
        }
      });
    }

    // 4. Call Mistral to generate a recipe
    const mistralResponse = await fetch(
      "https://api.mistral.ai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.MISTRAL_API_KEY}`
        },
        body: JSON.stringify({
          model: "mistral-small-latest",
          messages: [
            {
              role: "user", //Providing a nice prompt to mistral so that it can provide me with vaid content without hallucinating and overdoing anything.
              content: [
                `You are an API that returns ONLY valid JSON.`,
                `Create a recipe using ONLY these ingredients: ${ingredients.join(", ")}.`,
                `Output a JSON object with EXACTLY these fields:`,
                `"name" (string),`,
                `"ingredients" (array of strings),`,
                `"instructions" (string with numbered steps separated by newlines).`,
                `Rules:`,
                `- Do NOT include markdown.`,
                `- Do NOT include code fences.`,
                `- Do NOT include explanations.`,
                `- Do NOT include extra text before or after the JSON.`,
                `- Do NOT invent ingredients not provided.`,
                `Respond with ONLY the JSON object.`
              ].join(" ")
            }
          ]
        })
      }
    );

    if (!mistralResponse.ok) {
      const errText = await mistralResponse.text();
      throw new Error(`Mistral API error ${mistralResponse.status}: ${errText}`);
    }

    const mistralData = await mistralResponse.json();
    const recipeText  = mistralData.choices?.[0]?.message?.content || "";

    const cleaned   = recipeText.replace(/```json/gi, "").replace(/```/g, "").trim(); // this is a notmal Regex code trying to seperate the text from the special characters.
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);

    if (!jsonMatch) {
      throw new Error("Mistral did not return valid JSON");
    }

    const recipe = JSON.parse(jsonMatch[0]);

    if (!recipe.name || !Array.isArray(recipe.ingredients) || !recipe.instructions) {
      throw new Error("Recipe JSON is missing required fields (name, ingredients, instructions)");
    }

    const cleanRecipe = {
      recipeId:     Date.now().toString(),
      name:         String(recipe.name),
      ingredients:  recipe.ingredients.map(i => String(i).toLowerCase().trim()),
      instructions: Array.isArray(recipe.instructions)
        ? recipe.instructions.join("\n")
        : String(recipe.instructions),
      createdBy: "mistral"
    };

    await dynamo.send(
      new PutCommand({ TableName: tableName, Item: cleanRecipe })
    );

    return respond(200, {
      source: "mistral",
      recipe: {
        name:         cleanRecipe.name,
        ingredients:  cleanRecipe.ingredients,
        instructions: cleanRecipe.instructions
      }
    });

  } catch (err) {
    console.error("Handler error:", err);
    return respond(500, {
      error: err.message || "Internal server error"
    });
  }
};
