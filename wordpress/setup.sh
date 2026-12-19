#!/usr/bin/env bash
# Starts TensorPass's WordPress test site for the harness's WordPress lane and leaves it running: WordPress 6.8 with
# the AI Connect plugin at http://localhost:5046, its MCP server at /wp-json/aiconnect/v1/mcp, and the posts, pages and
# WooCommerce products of the plugin's own end to end script (integrations/wordpress/scripts/e2e.sh), so every result
# comes from the plugin's own test data. The stock is shown as a quantity, the e2e's "always" setting.
#   AICONNECT_DIR=~/aiconnect wordpress/setup.sh       # a checkout of tensorpass/aiconnect; its commit is recorded
#   wordpress/setup.sh down                             # removes the stack and its volumes
set -euo pipefail

aiconnect="${AICONNECT_DIR:-$HOME/aiconnect}"
compose_dir="$aiconnect/integrations/wordpress"
here="$(cd "$(dirname "$0")" && pwd)"
export COMPOSE_PROJECT_NAME=aiconnect-harness-wp
cd "$compose_dir"

if [[ "${1:-}" == down ]]; then
  docker compose --profile cli down -v
  rm -f "$here/site.json"
  exit 0
fi

docker compose up -d --wait
wp() {
  docker compose run --rm -T cli wp "$@"
}

if wp core is-installed 2>/dev/null; then
  echo "WordPress is already installed; nothing to add."
else
  # A password nobody needs: the harness reads the site as a visitor who is not signed in.
  wp core install --url=http://localhost:5046 --title='Sourdough Club' --admin_user=admin \
    --admin_password="$(openssl rand -hex 16)" --admin_email=admin@example.com --skip-email
  wp rewrite structure '/%postname%/'
  wp plugin activate aiconnect
  wp post create --post_type=post --post_status=publish --post_title='Feeding a sourdough starter' \
    --post_content='<!-- wp:paragraph --><p>Feed the starter twice a day with equal weights of flour and water.</p><!-- /wp:paragraph -->'
  wp post create --post_type=post --post_status=publish --post_title='Shaping a loaf' \
    --post_content='<!-- wp:heading --><h2>Shaping</h2><!-- /wp:heading --><!-- wp:paragraph --><p title="tension &gt; speed">Fold the dough&apos;s edges in.</p><!-- /wp:paragraph --><!-- wp:list --><ul><li>Fold</li><li>Roll</li></ul><!-- /wp:list -->'
  wp post create --post_type=post --post_status=publish --post_title='Cold proofing for members' --tags_input=members \
    --post_content='<!-- wp:paragraph --><p>Proof the dough at 4 degrees for 14 hours.</p><!-- /wp:paragraph -->'
  wp post create --post_type=post --post_status=draft --post_title='Draft about rye bread' \
    --post_content='This draft stays out of the tools.'
  questions="$(for n in $(seq 1 200); do
    printf '<!-- wp:paragraph --><p>Question %d: every class starts at nine and ends at noon.</p><!-- /wp:paragraph -->' "$n"
  done)"
  wp post create --post_type=page --post_status=publish --post_title='Class questions' \
    --post_content="$questions<!-- wp:paragraph --><p>Can I get a refund? Cancel up to 48 hours before a class for a full refund.</p><!-- /wp:paragraph -->"

  wp plugin install woocommerce --version=10.7.1 --activate
  product() {
    wp wc product create --user=admin --porcelain "$@"
  }
  cap="$(product --name='Trail Runner Cap' --regular_price=25)"
  product --name='Trail Runner Shoes' --regular_price=120 --sale_price=89 --manage_stock=true --stock_quantity=14 \
    --description='Lightweight trail running shoes with a grippy outsole for wet paths.'
  socks="$(product --name='Trail Runner Socks' --regular_price=15 --in_stock=false)"
  shirt="$(product --name='Trail Runner Shirt' --type=variable \
    --attributes='[{"name":"Size","options":["S","L"],"variation":true}]')"
  wp wc product_variation create "$shirt" --user=admin --regular_price=30 --attributes='[{"name":"Size","option":"S"}]'
  wp wc product_variation create "$shirt" --user=admin --regular_price=35 --attributes='[{"name":"Size","option":"L"}]'
  product --name='Trail Runner Kit' --type=grouped --grouped_products="[$cap,$socks]"
  product --name='Trail Runner Laces' --regular_price=5 --manage_stock=true --stock_quantity=2
  # e2e/hidden-prices.php hides the price of these two, as a plugin that hides prices does.
  product --name='Trail Runner Gloves' --regular_price=40 --sale_price=30 --manage_stock=true --stock_quantity=5
  product --name='Trail Runner Poles' --regular_price=60
  wp option update woocommerce_stock_format ''
fi

commit="$(git -C "$aiconnect" rev-parse HEAD)"
woo="$(wp plugin list --name=woocommerce --field=version)"
printf '{"aiconnectCommit":"%s","woocommerce":"%s","wordpressImage":"wordpress:6.8-php8.3-apache","composeDir":"%s"}\n' \
  "$commit" "$woo" "$compose_dir" > "$here/site.json"
echo "ready: http://localhost:5046 (plugin at $commit, WooCommerce $woo)"
