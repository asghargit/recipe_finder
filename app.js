const API_URL = "https://6csnadtk4j.execute-api.eu-north-1.amazonaws.com/prod/recipes";


const ingredientInput = document.getElementById("ingredientInput");
const addBtn = document.getElementById("addBtn");
const ingredientList = document.getElementById("ingredientList");
const submitBtn = document.getElementById("submitBtn");
const resultBox = document.getElementById("result");

let ingredients = [];

// Add ingredient
addBtn.addEventListener("click", () => {
  const value = ingredientInput.value.trim();
  if (!value) return;

  ingredients.push(value);
  ingredientInput.value = "";
  renderIngredients();
});

// Render ingredient list
function renderIngredients() {
  ingredientList.innerHTML = "";

  if (ingredients.length === 0) {
    ingredientList.innerHTML = `<li class="empty">No ingredients yet — add some above.</li>`;
    return;
  }

  ingredients.forEach((ing, index) => {
    const li = document.createElement("li");
    li.textContent = ing;
    ingredientList.appendChild(li);
  });
}

// Submit to backend
submitBtn.addEventListener("click", async () => {
  if (ingredients.length === 0) {
    alert("Please add at least one ingredient.");
    return;
  }

  resultBox.classList.remove("hidden");
  resultBox.textContent = "Finding the perfect recipe…";

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ingredients })
    });

    const data = await response.json();
    const parsed = JSON.parse(data.body);
    console.log("API response:", data);


    if (data.error) {
      resultBox.textContent = "Error: " + data.error;
      return;
    }

    const recipe = parsed.recipe;

    resultBox.textContent =
      `🍽️ ${recipe.name}\n\n` +
      `Ingredients:\n- ${recipe.ingredients.join("\n- ")}\n\n` +
      `Instructions:\n${recipe.instructions}`;

  } catch (err) {
    resultBox.textContent = "Something went wrong: " + err.message;
  }
});
